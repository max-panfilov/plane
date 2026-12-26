/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useEffect, useState } from "react";
import { API_BASE_URL } from "@plane/constants";
import { AuthRoot } from "@/components/account/auth-forms/auth-root";
import type { EAuthModes } from "@/helpers/authentication.helper";
import { AuthFooter } from "./footer";
import { AuthHeader, AuthHeaderBase } from "./header";

type AuthBaseProps = {
  authType: EAuthModes;
};

export function AuthBase({ authType }: AuthBaseProps) {
  const [mode, setMode] = useState<"pilot" | "only" | "off" | "error">();
  useEffect(() => {
    const ctrl = new AbortController();
    void fetch(API_BASE_URL + "/auth/studio/mode/", { signal: ctrl.signal, cache: "no-store" })
      .then(async (response) => {
        if (response.status === 404) return "off";
        if (!response.ok) return "error";
        const data = await response.json();
        return data.mode === "only" || data.mode === "pilot" || data.mode === "off" ? data.mode : "error";
      })
      .then((value) => {
        if (!ctrl.signal.aborted) setMode(value);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setMode("error");
      });
    return () => ctrl.abort();
  }, []);

  if (mode === "only" || mode === "error" || !mode) {
    return (
      <div className="flex h-screen flex-col items-center px-8 pt-6">
        <AuthHeaderBase pageTitle="Вход" />
        <main className="my-auto flex w-full max-w-sm flex-col items-center gap-5">
          <h1 className="text-heading-lg-semibold">Вход в Plane</h1>
          {mode === "only" ? (
            <StudioLogin />
          ) : (
            <p role="status">{mode ? "Сервис входа недоступен. Обновите страницу." : "Загрузка…"}</p>
          )}
        </main>
      </div>
    );
  }
  return (
    <div className="relative z-10 flex h-screen w-screen flex-col items-center overflow-hidden overflow-y-auto px-8 pt-6 pb-10">
      <AuthHeader type={authType} />
      {mode === "pilot" && <StudioLogin />}
      <AuthRoot authMode={authType} />
      <AuthFooter />
    </div>
  );
}

function StudioLogin() {
  return (
    <a
      href={API_BASE_URL + "/auth/studio/start/"}
      className="mt-6 rounded-md bg-accent-primary px-5 py-3 text-body-sm-medium text-on-color hover:bg-accent-primary-hover"
    >
      Войти через Studio Auth
    </a>
  );
}
