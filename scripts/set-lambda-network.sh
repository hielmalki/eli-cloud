#!/usr/bin/env bash
# Stellt die VPC-Subnets der Plattform-Lambda um. Terraform verwaltet die Funktion nicht,
# deshalb geschieht das hier per CLI. Dasselbe Skript dient als Rückweg: mit den alten
# Subnet-IDs und --ipv4 ist die Lambda in einem Befehl wieder auf dem NAT-Weg.
#
#   bash scripts/set-lambda-network.sh subnet-a,subnet-b,subnet-c          # neue Dual-Stack-Subnets
#   bash scripts/set-lambda-network.sh subnet-x,subnet-y,subnet-z --ipv4   # Rückweg auf die alten Subnets
set -euo pipefail

profile="${SSC_DEPLOY_AWS_PROFILE:-ssc-owner-test}"
region=eu-central-1
function_name=ssc-platform-backend
usage="Usage: bash scripts/set-lambda-network.sh <subnet-id,subnet-id,...> [--ipv4]"

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "$usage" >&2
  exit 1
fi

subnet_ids="$1"
ipv6_allowed=true
if [[ "${2:-}" == --ipv4 ]]; then
  ipv6_allowed=false
elif [[ $# -eq 2 ]]; then
  echo "$usage" >&2
  exit 1
fi

if [[ ! "$subnet_ids" =~ ^subnet-[0-9a-f]+(,subnet-[0-9a-f]+)*$ ]]; then
  echo "Subnet-IDs müssen kommagetrennt ohne Leerzeichen angegeben werden." >&2
  exit 1
fi

aws_args=(--profile "$profile" --region "$region" --no-cli-pager)

# Die Sicherheitsgruppen bleiben, wie sie sind. Nur Subnets und IPv6-Option ändern sich.
security_groups=$(aws lambda get-function-configuration "${aws_args[@]}" \
  --function-name "$function_name" \
  --query 'VpcConfig.SecurityGroupIds' --output text | tr '\t' ',')
if [[ -z "$security_groups" || "$security_groups" == None ]]; then
  echo "Die Funktion $function_name hat keine VPC-Konfiguration." >&2
  exit 1
fi

echo "Setze $function_name auf Subnets $subnet_ids (IPv6 erlaubt: $ipv6_allowed) ..."
aws lambda update-function-configuration "${aws_args[@]}" \
  --function-name "$function_name" \
  --vpc-config "SubnetIds=$subnet_ids,SecurityGroupIds=$security_groups,Ipv6AllowedForDualStack=$ipv6_allowed" \
  --query LastUpdateStatus --output text
aws lambda wait function-updated-v2 "${aws_args[@]}" --function-name "$function_name"

# Prüfen, dass AWS wirklich übernommen hat, was wir verlangt haben.
read -r actual_subnets actual_ipv6 <<< "$(aws lambda get-function-configuration "${aws_args[@]}" \
  --function-name "$function_name" \
  --query '[join(`,`, sort(VpcConfig.SubnetIds)), VpcConfig.Ipv6AllowedForDualStack]' --output text)"

expected_subnets=$(echo "$subnet_ids" | tr ',' '\n' | sort | paste -sd, -)
expected_ipv6=$([[ "$ipv6_allowed" == true ]] && echo True || echo False)
if [[ "$actual_subnets" != "$expected_subnets" || "$actual_ipv6" != "$expected_ipv6" ]]; then
  echo "Abweichung: Subnets=$actual_subnets, Ipv6AllowedForDualStack=$actual_ipv6" >&2
  exit 1
fi
echo "Verifiziert: Subnets=$actual_subnets, Ipv6AllowedForDualStack=$actual_ipv6"
