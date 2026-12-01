# Studio fork of Plane Community

The default branch `studio` started at upstream `v1.5.1`. Target feature PRs at `max-panfilov/plane:studio`. Use a separate comparison branch for each upstream upgrade.

    git remote add upstream https://github.com/makeplane/plane.git
    git fetch upstream --tags
    git fetch origin studio
    git switch -c upgrade/<version> origin/studio
    git merge --no-ff <upstream-release-tag>

Resolve conflicts, review the release notes and Compose changes, update the pinned frontend base in `studio/Dockerfile.web`, and test the upgrade. Merge upstream update PRs with a merge commit to retain their ancestry. Build the production release from the resulting full commit. Use downstream release tags such as `v1.5.1-studio.1`.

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
