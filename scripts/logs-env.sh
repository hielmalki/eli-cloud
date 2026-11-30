# Gemeinsame Einstellungen der logs-*.sh Skripte. Wird eingebunden, nicht direkt aufgerufen.
# Profil und Region lassen sich beim Aufruf überschreiben: AWS_PROFILE=anderes scripts/logs-all.sh
export AWS_PROFILE="${AWS_PROFILE:-ssc-terraform}"
export AWS_REGION="${AWS_REGION:-eu-central-1}"
# Ohne diese Variable hält die AWS CLI Zeilen zurück, wenn sie in eine Pipe schreibt.
export PYTHONUNBUFFERED=1

if ! aws sts get-caller-identity > /dev/null; then
  echo "Keine gültige AWS-Anmeldung. Bitte zuerst: aws login --profile $AWS_PROFILE" >&2
  exit 1
fi

# Folgt einer Log-Gruppe. Weitere Argumente gehen an "aws logs tail", zum Beispiel --since 1h.
tail_group() {
  local group="$1"
  shift
  aws logs tail "$group" --follow --since 10m --format short "$@"
}
