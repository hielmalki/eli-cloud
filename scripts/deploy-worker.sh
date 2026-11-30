#!/usr/bin/env bash
# Lädt den Code des Release-Workers hoch. Die Funktion selbst legt Terraform an (terraform/worker.tf.json),
# hier wird nur der Code ersetzt. Das Paket ist dasselbe wie beim Plattform-Backend, nur der Einstieg ist
# ein anderer (backend/worker.handler).
set -euo pipefail

cd "$(dirname "$0")/.."
profile="${SSC_DEPLOY_AWS_PROFILE:-default}"
region="${SSC_AWS_REGION:-eu-central-1}"
function_name="${SSC_WORKER_FUNCTION_NAME:-ssc-release-worker}"
package_only=false
if [[ "${1:-}" == --package-only ]]; then
  package_only=true
elif [[ $# -ne 0 ]]; then
  echo "Usage: bash scripts/deploy-worker.sh [--package-only]" >&2
  exit 1
fi

# Gibt zu jedem Schritt die Dauer aus, damit sichtbar bleibt, wo die Zeit hingeht.
started=$SECONDS
lap() {
  echo "  ... $1: $((SECONDS - started)) s"
  started=$SECONDS
}

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
mkdir -p "$workdir/code/"{backend,mcp,certs}
cp package.json package-lock.json "$workdir/code/"
for file in backend/*.mjs; do
  [[ "$file" == *.test.mjs ]] || cp "$file" "$workdir/code/backend/"
done
cp mcp/{requirements.mjs,releaseArchive.mjs,publish.mjs,catalog.mjs,app-requirements.json,tools.json,resources.json,prompts.json} "$workdir/code/mcp/"

archive="$workdir/ssc-release-worker.zip"
(
  cd "$workdir/code"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
  lap 'npm ci'

  # Node lädt von den AWS-Paketen nur dist-cjs. Typen, ES-Module, Source Maps und Texte würden
  # die ZIP vergrößern und den Upload verlängern, ohne dass die Funktion sie je liest.
  find node_modules -type d \( -name dist-types -o -name dist-es \) -prune -exec rm -rf {} +
  find node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.md' \) -delete
  lap 'prune'
  curl --fail --silent --show-error --location \
    "https://truststore.pki.rds.amazonaws.com/$region/$region-bundle.pem" \
    --output certs/rds-ca.pem
  node --input-type=module -e "import('./backend/worker.mjs').then(({ handler }) => { if (typeof handler !== 'function') process.exit(1) })"
  zip -q -r "$archive" backend mcp certs package.json node_modules
)
lap 'zip'
echo "Package size: $(du -h "$archive" | cut -f1)"

if "$package_only"; then
  unzip -tq "$archive"
  echo "Worker package verified without uploading."
  exit 0
fi

aws_args=(--profile "$profile" --region "$region" --no-cli-pager)
echo "Uploading $function_name in $region with profile $profile ..."
expected_hash=$(openssl dgst -sha256 -binary "$archive" | openssl base64 -A)
aws lambda update-function-code "${aws_args[@]}" --function-name "$function_name" \
  --zip-file "fileb://$archive" --query LastUpdateStatus --output text
lap 'upload'
aws lambda wait function-updated-v2 "${aws_args[@]}" --function-name "$function_name"
lap 'AWS applies the code (wait)'

read -r actual_hash handler <<< "$(aws lambda get-function-configuration "${aws_args[@]}" \
  --function-name "$function_name" --query '[CodeSha256, Handler]' --output text)"
if [[ "$actual_hash" != "$expected_hash" ]]; then
  echo "Lambda code checksum differs from the uploaded archive." >&2
  exit 1
fi
echo "Lambda code verified by SHA-256."
if [[ "$handler" != backend/worker.handler ]]; then
  echo "In the AWS console set Runtime settings → Handler to backend/worker.handler (currently $handler)." >&2
  exit 1
fi

# Jede geprüfte Bereitstellung wird als unveränderliche Version festgehalten (Lambda-Konsole →
# Tab „Versionen"). --code-sha256 verhindert, dass eine parallel hochgeladene andere Fassung
# versehentlich veröffentlicht wird. Die Beschreibung nennt den Git-Stand und den Zeitpunkt.
commit=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
git diff --quiet HEAD 2>/dev/null || commit="$commit-dirty"
version=$(aws lambda publish-version "${aws_args[@]}" --function-name "$function_name" \
  --code-sha256 "$expected_hash" \
  --description "$commit $(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --query Version --output text)
echo "Published Lambda version $version ($commit)."
