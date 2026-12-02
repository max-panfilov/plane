# Studio fork of Plane Community

The protected default branch is `studio`. It started at upstream `v1.5.1`. In a clone of this fork, `origin` points to `max-panfilov/plane` and `upstream` points to `makeplane/plane`.

## Ship a feature through a pull request

1. Fetch `origin/studio` and start a task branch from it in a dedicated worktree. Keep each PR focused on one change.
2. Commit and push the task branch to `origin`. Open the PR against **`max-panfilov/plane:studio`**. GitHub also offers the parent repository as a destination for fork PRs, so check the base repository.
3. Review the diff, then run `studio/check-revision.sh HEAD` from the task checkout. The operator starts this check explicitly. If you push another commit, rerun it for the new head.
4. Once the required `studio/web` check passes, merge the PR. For a production release, fetch `origin/studio` and run the check for the exact merge commit shown on the PR. Use that same SHA for publication and rollout.

## Bring in an upstream release

Add the remote once if the clone only has `origin`.

    git remote add upstream https://github.com/makeplane/plane.git

Choose a published stable release tag. The following commands create an upgrade worktree from the current fork and preserve the upstream commit history.

    tag=vX.Y.Z  # Replace with the published tag before running the commands below.
    git fetch upstream tag "$tag"
    git fetch origin studio
    git worktree add -b "upgrade/$tag" "../plane-upgrade-$tag" origin/studio
    cd "../plane-upgrade-$tag"
    git merge --no-ff "$tag"

Resolve conflicts, review the release notes and Compose changes, and update the pinned frontend base in [studio/Dockerfile.web](Dockerfile.web) to the matching upstream image digest. Test both upstream migrations and the Studio-specific behavior. Open an upgrade PR targeting `studio` and follow the same review and CI steps as for a feature. **Use a merge commit for the upgrade PR** so Git can use this release as the common ancestor for the next update.

## Web builds

For a feature PR, review its full head SHA, then run `studio/check-revision.sh <sha>` from the operator checkout. This calls the dedicated CI account via SSH and reports the required `studio/web` status to GitHub. Run it again for the merged `studio` SHA before publishing. The CI SSH identity only accepts a full commit and the CI account has no production or registry publishing credentials. Build logs and the tested image ID are under `~/releases/<sha>/` on CI.

To reproduce the build manually, use the project's isolated rootless Docker engine on the trusted Linux CI host. Check out the exact reviewed commit in a clean checkout. In the repository root:

    export STUDIO_REVISION=$(git rev-parse HEAD)
    export STUDIO_IMAGE=plane-studio-web:$STUDIO_REVISION
    docker buildx bake -f studio/docker-bake.hcl --load web
    studio/check-web.sh "$STUDIO_IMAGE" "$STUDIO_REVISION"

The build compiles the web client with Plane's release Dockerfile and serves it in the matching upstream runtime. Help → Source code links to the deployed commit. A successful PR build can be reported as the GitHub commit status `studio/web` on the tested SHA.

## Publication and rollout

On CI, the release operator runs the reviewed `studio/publish-web.sh <merged-sha>` with publisher credentials. It verifies the registry manifest and image configuration against the tested image and prints a digest-pinned reference. Record the returned registry digest and source SHA in the GitHub release. On the production host, pull that digest and deploy it as the Compose `web.image` using `up -d --no-deps --pull never web`. The workspace API, worker, scheduler and migrator share the upstream backend image for a frontend-only release.

Keep the production Caddyfile mount for the asset rate limit and the existing infrastructure image pins. Before rollout, save the previous image reference and Compose configuration. Verify the public page, the source link, the signed-in workspace header and its adjacent controls. To roll back a web-only release, restore the previous image reference and recreate only `web`. For an upstream release with database migrations, test against a restored snapshot and follow the full release backup and data-parity procedure.

## Identify the release in production

Open **Help → Source code** in the workspace to see the exact deployed commit. Record the source SHA and registry manifest digest together in a downstream GitHub release. The [first Studio release](https://github.com/max-panfilov/plane/releases/tag/v1.5.1-studio.1) and its [feature PR](https://github.com/max-panfilov/plane/pull/1) are a worked example. A documentation-only merge updates the guide on GitHub and needs no production rollout.

## Task time tracking

The web client and Django API both ship for a time-tracking release. The API, workers, scheduler and migrator use the same backend image. The CI build runs the web artifact check and the PostgreSQL tests in `studio/check-time-api.sh`. Publish each verified component from the merged SHA with `studio/publish-web.sh <sha> web` and `studio/publish-web.sh <sha> api`. Record both digests. Rehearse migrations on a restored database before promoting the backend, then promote the web image. Preserve the previous references and the database backup for recovery.

See the [worklog design](time-tracking.md) for timer switching, entry editing, access rules and the acceptance scenario.
