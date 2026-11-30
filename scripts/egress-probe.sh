#!/usr/bin/env bash
# Prüft vor dem Entfernen des NAT Gateways, ob die Plattform aus den neuen Dual-Stack-Subnets
# alles erreicht. Legt eine Wegwerf-Lambda an, ruft sie einmal auf und löscht sie wieder.
#
#   bash scripts/egress-probe.sh subnet-a,subnet-b,subnet-c
#
# Die Probe nutzt Ausführungsrolle und Sicherheitsgruppen der Plattform-Lambda. Zugangsdaten
# werden gelesen, aber nie ausgegeben.
set -euo pipefail

cd "$(dirname "$0")/.."
profile="${SSC_DEPLOY_AWS_PROFILE:-ssc-owner-test}"
region=eu-central-1
platform_function=ssc-platform-backend
probe_function=ssc-egress-probe

if [[ $# -ne 1 || ! "$1" =~ ^subnet-[0-9a-f]+(,subnet-[0-9a-f]+)*$ ]]; then
  echo "Usage: bash scripts/egress-probe.sh <subnet-id,subnet-id,...>" >&2
  exit 1
fi
subnet_ids="$1"
aws_args=(--profile "$profile" --region "$region" --no-cli-pager)

query() { aws lambda get-function-configuration "${aws_args[@]}" --function-name "$platform_function" --query "$1" --output text; }

role_arn=$(query Role)
security_groups=$(query 'VpcConfig.SecurityGroupIds' | tr '\t' ',')
pool_id=$(query 'Environment.Variables.COGNITO_USER_POOL_ID')
bucket=$(query 'Environment.Variables.SSC_RELEASE_SOURCE_BUCKET')
database_host=$(query 'Environment.Variables.DATABASE_URL' | node -e "process.stdout.write(new URL(require('fs').readFileSync(0, 'utf8').trim()).hostname)")

workdir=$(mktemp -d)
cleanup() {
  rm -rf "$workdir"
  aws lambda delete-function "${aws_args[@]}" --function-name "$probe_function" >/dev/null 2>&1 || true
}
trap cleanup EXIT

cp scripts/egress-probe/index.mjs "$workdir/index.mjs"
(cd "$workdir" && zip -q probe.zip index.mjs)

# Eine übrig gebliebene Probe aus einem früheren Lauf zuerst entfernen.
aws lambda delete-function "${aws_args[@]}" --function-name "$probe_function" >/dev/null 2>&1 || true

echo "Lege $probe_function in $subnet_ids an ..."
aws lambda create-function "${aws_args[@]}" \
  --function-name "$probe_function" \
  --runtime nodejs22.x --handler index.handler --timeout 30 --memory-size 256 \
  --role "$role_arn" \
  --zip-file "fileb://$workdir/probe.zip" \
  --vpc-config "SubnetIds=$subnet_ids,SecurityGroupIds=$security_groups,Ipv6AllowedForDualStack=true" \
  --environment "Variables={PROBE_POOL_ID=$pool_id,PROBE_BUCKET=$bucket,PROBE_DB_HOST=$database_host}" \
  --query State --output text
aws lambda wait function-active-v2 "${aws_args[@]}" --function-name "$probe_function"

echo "Rufe die Probe auf ..."
aws lambda invoke "${aws_args[@]}" --function-name "$probe_function" \
  --cli-binary-format raw-in-base64-out "$workdir/result.json" >/dev/null

node -e "
const { allOk, results } = JSON.parse(require('fs').readFileSync('$workdir/result.json', 'utf8'))
for (const [name, entry] of Object.entries(results)) {
  console.log((entry.ok ? 'OK    ' : 'FEHLER') + '  ' + name + '  -  ' + entry.detail)
}
console.log(allOk ? '\nAlles grün. NAT kann entfernt werden.' : '\nMindestens eine Prüfung ist rot. NAT NICHT entfernen.')
process.exit(allOk ? 0 : 1)
"
