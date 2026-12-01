#!/usr/bin/env bash
# ActionBrain Notetaker on a SHARED server: Vexa Lite (Apache-2.0, v0.12) with rootless Podman, as the unprivileged user
# "actionbrain". Mirrors Vexa's deploy/lite/Makefile "up" target (v0.12.28) with these differences:
#   * nothing is published on public addresses: only the API gateway, on 127.0.0.1:8056 (a TLS proxy in front is separate)
#   * random internal passwords (Postgres, storage, admin token) instead of the published defaults
#   * local CPU speech-to-text with a MULTILINGUAL model (default faster-whisper-base: fast enough on an older CPU; set WHISPER_MODEL=Systran/faster-whisper-small for better Tamil on a faster machine), so no transcription key is needed
#   * no terminal / agent ports, no Claude credentials mounted
# Resource caps come from the user's systemd slice (CPUQuota=400%, MemoryLimit=12G), set once by root.
# Usage:  bash vexa-lite-podman.sh up | down | status
set -euo pipefail

DIR="$HOME/actionbrain"
ENV_FILE="$DIR/vexa.env"
NET=vexa-lite-net
PG=vexa-lite-postgres; PG_IMAGE=docker.io/library/postgres:17-alpine
ST=vexa-lite-storage;  ST_IMAGE=docker.io/versity/versitygw:v1.8.0@sha256:30292fc2eeacc67a36993b01f7a7a5e3361a19cced0e80c1d71cfa2a4b0a2499
WH=vexa-lite-whisper;  WH_IMAGE=docker.io/fedirz/faster-whisper-server:latest-cpu
APP=vexa-lite;         APP_IMAGE="docker.io/vexaai/vexa-lite:${VEXA_TAG:-v012}"
WHISPER_MODEL="${WHISPER_MODEL:-Systran/faster-whisper-base}"
# The speech container runs 8-bit with as many threads as the CPU cap (CPUQuota=400%): ~30% faster on an older Xeon than the
# defaults (float32, every core). Measured: 11 s of speech in 4.9 s instead of 6.7 s.
BUCKET=vexa

rand() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32; }

seed_env() {
  mkdir -p "$DIR"
  if [ ! -f "$ENV_FILE" ]; then
    umask 077
    cat > "$ENV_FILE" <<EOF
PG_PASSWORD=$(rand)
STORAGE_ACCESS_KEY=ab$(rand | head -c 16)
STORAGE_SECRET_KEY=$(rand)
ADMIN_TOKEN=$(rand)
EOF
    echo "  ✓ created $ENV_FILE (random internal secrets, readable only by actionbrain)"
  fi
  # shellcheck disable=SC1090
  set -a; . "$ENV_FILE"; set +a
}

wait_for() { # name, command...
  local name=$1; shift
  for _ in $(seq 1 60); do if "$@" >/dev/null 2>&1; then echo "  ✓ $name ready"; return 0; fi; sleep 5; done
  echo "  ✗ $name did not become ready"; return 1
}

up() {
  seed_env
  podman network exists $NET || podman network create $NET >/dev/null

  echo "Storage ($ST)..."
  if ! podman container exists $ST; then
    podman run -d --name $ST --network $NET --restart unless-stopped \
      -e ROOT_ACCESS_KEY="$STORAGE_ACCESS_KEY" -e ROOT_SECRET_KEY="$STORAGE_SECRET_KEY" \
      -v vexa-lite-storagedata:/srv/vexa-storage --entrypoint /bin/sh "$ST_IMAGE" -c \
      'mkdir -p /srv/vexa-storage/data /srv/vexa-storage/iam && exec versitygw --port :9000 --health /health --iam-dir /srv/vexa-storage/iam --quiet posix /srv/vexa-storage/data' >/dev/null
  fi
  wait_for storage podman exec $ST wget -q -O /dev/null http://127.0.0.1:9000/health
  podman run --rm --network $NET -e ADMIN_ACCESS_KEY="$STORAGE_ACCESS_KEY" -e ADMIN_SECRET_KEY="$STORAGE_SECRET_KEY" \
    "$ST_IMAGE" admin --endpoint-url http://$ST:9000 create-bucket --bucket $BUCKET --owner "$STORAGE_ACCESS_KEY" >/dev/null 2>&1 || true

  echo "PostgreSQL ($PG)..."
  if ! podman container exists $PG; then
    podman run -d --name $PG --network $NET --restart unless-stopped \
      -e POSTGRES_DB=vexa -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD="$PG_PASSWORD" -e TZ=UTC -e PGTZ=UTC \
      -v vexa-lite-pgdata:/var/lib/postgresql/data "$PG_IMAGE" -c idle_in_transaction_session_timeout=60000 >/dev/null
  fi
  wait_for postgres podman exec $PG pg_isready -U postgres -d vexa -q

  echo "Speech-to-text on this server ($WH, $WHISPER_MODEL)..."
  if ! podman container exists $WH; then
    podman run -d --name $WH --network $NET --restart unless-stopped \
      -e WHISPER__MODEL="$WHISPER_MODEL" -e WHISPER__INFERENCE_DEVICE=cpu -e WHISPER__TTL=-1 \
      -e WHISPER__COMPUTE_TYPE=int8 -e WHISPER__CPU_THREADS="${WHISPER_THREADS:-4}" \
      -p 127.0.0.1:8083:8000 -v vexa-lite-hf:/root/.cache/huggingface "$WH_IMAGE" >/dev/null
  fi
  wait_for speech-to-text curl -sf http://127.0.0.1:8083/health

  echo "Vexa Lite ($APP_IMAGE)..."
  podman rm -f $APP >/dev/null 2>&1 || true
  podman run -d --name $APP --shm-size=2g --network $NET --restart unless-stopped \
    -p 127.0.0.1:8056:8056 \
    -e DB_HOST=$PG -e DB_PORT=5432 -e DB_NAME=vexa -e DB_USER=postgres -e DB_PASSWORD="$PG_PASSWORD" \
    -e ADMIN_API_TOKEN="$ADMIN_TOKEN" -e ADMIN_TOKEN="$ADMIN_TOKEN" \
    -e TRANSCRIPTION_SERVICE_URL="http://$WH:8000" -e TRANSCRIPTION_SERVICE_TOKEN= \
    -e MINIO_ENDPOINT=$ST:9000 -e MINIO_ACCESS_KEY="$STORAGE_ACCESS_KEY" -e MINIO_SECRET_KEY="$STORAGE_SECRET_KEY" \
    -e MINIO_BUCKET=$BUCKET -e MINIO_SECURE=false \
    -e VEXA_PUBLIC_API_URL=http://localhost:8056 \
    --log-opt max-size=20m \
    "$APP_IMAGE" >/dev/null
  wait_for "Vexa API (127.0.0.1:8056)" curl -sf http://127.0.0.1:8056/health
  systemctl --user enable --now podman-restart.service >/dev/null 2>&1 || true  # start again after a server reboot
  echo "Done. Nothing is published publicly; the API answers on 127.0.0.1:8056 only."
}

down() {
  podman rm -f $APP $WH $PG $ST >/dev/null 2>&1 || true
  podman network rm $NET >/dev/null 2>&1 || true
  echo "Stopped (data volumes kept; 'podman volume rm vexa-lite-pgdata vexa-lite-storagedata vexa-lite-hf' to wipe)."
}

status() { podman ps --format '{{.Names}}  {{.Status}}  {{.Ports}}'; podman stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' 2>/dev/null || true; }

case "${1:-}" in up) up ;; down) down ;; status) status ;; *) echo "usage: $0 up|down|status"; exit 1 ;; esac
