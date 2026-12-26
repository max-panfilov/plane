# SPDX-License-Identifier: AGPL-3.0-only
"""Optional OIDC for pre-linked accounts. No matching by email, no registration."""
import base64
import hashlib
import json
import os
import secrets
import time
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from uuid import UUID

import jwt
import requests
from django.conf import settings
from django.contrib.auth import SESSION_KEY, logout
from django.core.cache import cache
from django.core.exceptions import ImproperlyConfigured
from django.http import HttpResponse, HttpResponseRedirect, JsonResponse

from plane.authentication.utils.login import user_login
from plane.db.models import User
from plane.license.models import InstanceAdmin
from plane.utils.host import base_host

CLIENT = "studio-plane"
PREFIX = "/auth/studio/"
ADMIN = "/auth/instances/studio/"
SIGN_OUT = {"/auth/sign-out/", "/auth/spaces/sign-out/", "/api/instances/admins/sign-out/"}
KEEP = SIGN_OUT | {"/auth/get-csrf-token/"}
SESSION = "studio_identity"


def configuration():
    path = os.environ.get("STUDIO_AUTH_CONFIG")
    if not path:
        return None
    cfg = json.loads(Path(path).read_text())
    issuer = urlsplit(cfg["issuer"])
    if (
        cfg["mode"] not in ("pilot", "only")
        or issuer.scheme != "https"
        or not issuer.hostname
        or issuer.query or issuer.fragment or issuer.username
        or not settings.WEB_URL.startswith("https://")
        or not settings.SESSION_COOKIE_SECURE
        or len(cfg["secret"]) < 32
        or not cfg["accounts"]
    ):
        raise ImproperlyConfigured("Invalid Studio Auth settings")
    for key, value in cfg["accounts"].items():
        if str(UUID(key)) != key or str(UUID(value)) != value:
            raise ImproperlyConfigured("Invalid Studio Auth binding")
    if len(set(cfg["accounts"].values())) != len(cfg["accounts"]):
        raise ImproperlyConfigured("Ambiguous Studio Auth binding")
    return cfg


def uri(cfg, endpoint):
    return cfg["issuer"] + "/protocol/openid-connect/" + endpoint


def exchange(cfg, endpoint, **data):
    response = requests.post(
        uri(cfg, endpoint), data=dict(data, client_id=CLIENT, client_secret=cfg["secret"]),
        timeout=(3, 5), allow_redirects=False,
    )
    if response.status_code != 200:
        raise ValueError("Provider refused request")
    return response.json()


def identity(cfg, flow, tokens):
    key = jwt.PyJWKClient(uri(cfg, "certs"), timeout=5).get_signing_key_from_jwt(tokens["id_token"])
    claims = jwt.decode(
        tokens["id_token"], key.key, algorithms=["RS256"], audience=CLIENT, issuer=cfg["issuer"],
        options={"require": ["sub", "iat", "exp", "nonce", "azp"]},
    )
    if claims["azp"] != CLIENT or not secrets.compare_digest(claims["nonce"], flow["nonce"]):
        raise ValueError("Unexpected identity")
    return claims["sub"]


def active(cfg, token, subject):
    result = exchange(cfg, "token/introspect", token=token)
    aud = result.get("aud")
    return (
        result.get("active") is True and result.get("sub") == subject
        and result.get("iss") == cfg["issuer"] and result.get("client_id") == CLIENT
        and CLIENT in (aud if isinstance(aud, list) else [aud]) and result["exp"] > time.time()
    )


def enter(request, cfg, prefix):
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    callback = settings.WEB_URL.rstrip("/") + prefix + "callback/"
    request.session["studio_flow"] = dict(
        state=state, nonce=nonce, verifier=verifier, callback=callback, prefix=prefix,
        space=request.GET.get("space") == "1", created=time.time(),
    )
    params = urlencode(dict(
        client_id=CLIENT, redirect_uri=callback, scope="openid", response_type="code",
        code_challenge=challenge, code_challenge_method="S256", nonce=nonce, state=state,
    ))
    return HttpResponseRedirect(uri(cfg, "auth") + "?" + params)


def callback(request, cfg, prefix):
    flow = request.session.pop("studio_flow", None)
    if not flow or flow["prefix"] != prefix or time.time() - flow["created"] > 300:
        raise ValueError("Expired login")
    if (
        len(request.GET.getlist("state")) != 1 or len(request.GET.getlist("code")) != 1
        or not secrets.compare_digest(request.GET["state"], flow["state"])
        or request.GET.get("iss", cfg["issuer"]) != cfg["issuer"]
        or not cache.add("studio:used:" + flow["state"], True, timeout=310)
    ):
        raise ValueError("Invalid login")
    tokens = exchange(
        cfg, "token", grant_type="authorization_code", code=request.GET["code"],
        code_verifier=flow["verifier"], redirect_uri=flow["callback"],
    )
    subject = identity(cfg, flow, tokens)
    uid = cfg["accounts"].get(subject)
    admin = prefix == ADMIN
    space = not admin and flow["space"]
    if not uid or not active(cfg, tokens["access_token"], subject):
        raise ValueError("No account")
    user = User.objects.get(pk=uid, is_active=True, is_bot=False)
    if admin and not InstanceAdmin.objects.filter(user=user).exists():
        raise ValueError("No admin grant")
    ttl = min(int(tokens["expires_in"]), 900)
    if ttl <= 0:
        raise ValueError("Expired")
    reference = "studio:session:" + secrets.token_urlsafe(32)
    cache.set(reference, tokens["access_token"], timeout=ttl)
    request.session.flush()
    request.session[SESSION] = dict(
        reference=reference, subject=subject, issuer=cfg["issuer"], admin=admin,
        checked=time.time(), expires=time.time() + ttl,
    )
    user_login(request, user, is_app=not admin and not space, is_admin=admin, is_space=space)
    request.session.set_expiry(ttl)
    return HttpResponseRedirect(base_host(request, is_app=not admin and not space, is_admin=admin, is_space=space))


def valid(request, cfg, binding):
    if not binding:
        return cfg["mode"] != "only"
    subject = binding["subject"]
    if (
        binding["issuer"] != cfg["issuer"] or binding["expires"] <= time.time()
        or cfg["accounts"].get(subject) != str(request.user.pk)
        or binding["admin"] != ("instances" in request.path)
        or not request.user.is_active or request.user.is_bot
    ):
        return False
    if time.time() - binding["checked"] >= 30:
        token = cache.get(binding["reference"])
        if not token or not active(cfg, token, subject):
            return False
        binding["checked"] = time.time()
        request.session[SESSION] = binding
    return True


def denied():
    return HttpResponse("Studio Auth: доступ не подтверждён. Обратитесь к администратору.", status=403)


class StudioAuth:
    """After Django auth, before request logging. Leave API-key authentication to DRF."""

    def __init__(self, get_response):
        self.get_response = get_response
        self.cfg = configuration()

    def __call__(self, request):
        path = request.path_info
        cfg = self.cfg
        if path == PREFIX + "mode/":
            return JsonResponse({"mode": cfg["mode"] if cfg else "off"}, headers={"Cache-Control": "no-store"})
        if not cfg:
            return self.get_response(request)
        if path == "/api/studio/workbench/":
            from .studio_workbench import handle
            return handle(request, cfg)
        for prefix in (PREFIX, ADMIN):
            if path in (prefix + "start/", prefix + "callback/"):
                if request.method != "GET":
                    return denied()
                try:
                    response = enter(request, cfg, prefix) if path.endswith("/start/") else callback(request, cfg, prefix)
                except (ValueError, TypeError, KeyError, jwt.PyJWTError, User.DoesNotExist, requests.RequestException):
                    response = denied()
                response["Cache-Control"] = "no-store"
                response["Referrer-Policy"] = "no-referrer"
                return response
        if cfg["mode"] == "only" and (
            (path.startswith("/auth/") and path not in KEEP)
            or path in ("/api/instances/admins/sign-in/", "/api/instances/admins/sign-up/")
        ):
            return denied()
        if SESSION_KEY in request.session:
            binding = request.session.get(SESSION)
            if binding and path in SIGN_OUT and request.method == "POST":
                if request.headers.get("Origin") != settings.WEB_URL.rstrip("/"):
                    return denied()
                cache.delete(binding["reference"])
                logout(request)
                return HttpResponseRedirect(uri(cfg, "logout") + "?" + urlencode({"client_id": CLIENT}))
            try:
                if not valid(request, cfg, binding):
                    logout(request)
                    return denied()
            except (requests.RequestException, ValueError, KeyError, TypeError):
                return HttpResponse(status=503)
        return self.get_response(request)
