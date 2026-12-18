#!/bin/bash

set -Eeuo pipefail

usage() {
  cat >&2 <<'EOF'
Usage:
  tools/build-release-image.sh OUTPUT.oci.tar
  tools/build-release-image.sh --export-context OUTPUT.tar

Build a normalized Linux/amd64 OCI archive from the exact clean HEAD commit.
The audit-only --export-context form writes the normalized Git archive and does
not invoke Docker.
EOF
}

die() {
  printf 'release build refused: %s\n' "$*" >&2
  exit 1
}

mode=build
case "$#" in
  1)
    output_input=$1
    ;;
  2)
    [[ $1 == --export-context ]] || {
      usage
      exit 64
    }
    mode=export-context
    output_input=$2
    ;;
  *)
    usage
    exit 64
    ;;
esac

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
repo_root=$(git -C "$script_dir/.." rev-parse --show-toplevel) || die "the builder is not inside a Git worktree"
repo_root=$(cd -- "$repo_root" && pwd -P)

[[ -z $(git -C "$repo_root" status --porcelain=v1 --untracked-files=all) ]] ||
  die "the source worktree is not clean"

revision=$(git -C "$repo_root" rev-parse --verify 'HEAD^{commit}') || die "HEAD is not a commit"
[[ $revision =~ ^[0-9a-f]{40}$ ]] || die "HEAD did not resolve to a full SHA-1 commit ID"
source_tree=$(git -C "$repo_root" rev-parse --verify "$revision^{tree}") || die "cannot resolve the source tree"
source_date_epoch=$(git -C "$repo_root" show -s --format=%ct "$revision") || die "cannot read the commit timestamp"
[[ $source_date_epoch =~ ^[0-9]+$ ]] || die "the commit timestamp is malformed"

output_parent=$(dirname -- "$output_input")
output_name=$(basename -- "$output_input")
[[ $output_name != . && $output_name != .. && -n $output_name ]] || die "the output filename is invalid"
[[ -d $output_parent ]] || die "the output directory does not exist: $output_parent"
output_parent=$(cd -- "$output_parent" && pwd -P)
output="$output_parent/$output_name"
[[ ! -e $output && ! -L $output ]] || die "the output already exists: $output"
case "$output" in
  "$repo_root" | "$repo_root"/*)
    die "the output must be outside the source worktree"
    ;;
esac

umask 077
temp_root=$(mktemp -d /tmp/systema-window-release.XXXXXX)
case "$temp_root" in
  /tmp/systema-window-release.*) ;;
  *) die "mktemp returned an unexpected path" ;;
esac
cleanup() {
  if [[ -n ${temp_root:-} && -d $temp_root ]]; then
    case "$temp_root" in
      /tmp/systema-window-release.*) rm -rf -- "$temp_root" ;;
      *) printf 'refusing to remove unexpected temporary path: %s\n' "$temp_root" >&2 ;;
    esac
  fi
}
trap cleanup EXIT

context_tar="$temp_root/context.tar"
git -C "$repo_root" -c tar.umask=0022 archive \
  --format=tar \
  --output="$context_tar" \
  "$revision"

embedded_revision=$(git get-tar-commit-id < "$context_tar")
[[ $embedded_revision == "$revision" ]] || die "the normalized context does not identify the selected commit"
context_sha256=$(sha256sum "$context_tar" | awk '{print $1}')

if [[ $mode == export-context ]]; then
  install -m 0600 -- "$context_tar" "$output"
  printf 'revision=%s\nsourceTree=%s\nsourceDateEpoch=%s\nnormalizedContextSHA256=%s\noutput=%s\n' \
    "$revision" "$source_tree" "$source_date_epoch" "$context_sha256" "$output"
  exit 0
fi

built_archive="$temp_root/image.oci.tar"
docker buildx build \
  --provenance=false \
  --pull=false \
  --no-cache \
  --platform linux/amd64 \
  --build-arg "SOURCE_DATE_EPOCH=$source_date_epoch" \
  --build-arg "SYSTEMA_VCS_REF=$revision" \
  --output "type=oci,name=systema-window:release-candidate,dest=$built_archive,rewrite-timestamp=true" \
  - < "$context_tar"

archive_sha256=$(sha256sum "$built_archive" | awk '{print $1}')
[[ ! -e $output && ! -L $output ]] || die "the output appeared during the build: $output"
install -m 0600 -- "$built_archive" "$output"
[[ $(sha256sum "$output" | awk '{print $1}') == "$archive_sha256" ]] || die "the retained output digest changed"
printf 'revision=%s\nsourceTree=%s\nsourceDateEpoch=%s\nnormalizedContextSHA256=%s\noutput=%s\narchiveSHA256=%s\n' \
  "$revision" "$source_tree" "$source_date_epoch" "$context_sha256" "$output" "$archive_sha256"
