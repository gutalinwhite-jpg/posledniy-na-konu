#!/usr/bin/env bash
set -Eeuo pipefail

# Bridge Icon — installer for Timeweb Cloud / Ubuntu 24.04.
# Run from the extracted project directory: sudo bash deploy/install-timeweb.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Запусти установщик от root: sudo bash deploy/install-timeweb.sh"
  exit 1
fi

for required in docker-compose.yml Dockerfile package.json server.js public; do
  if [[ ! -e "$ROOT_DIR/$required" ]]; then
    echo "Не найден обязательный файл: $required"
    echo "Распакуй архив целиком и запускай установщик из папки bridge50."
    exit 1
  fi
done

if [[ ! -f /etc/os-release ]] || ! grep -qi 'ubuntu' /etc/os-release; then
  echo "Установщик рассчитан на Ubuntu 24.04. Обнаружена другая ОС."
  exit 1
fi

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "Устанавливаю Docker и Docker Compose..."
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2
fi
systemctl enable --now docker

if [[ -f .env ]]; then
  echo "Найден существующий .env — не перезаписываю его, чтобы сохранить настройки и ключи."
else
  echo
  echo "Настройка подключения. Домен нужен для HTTPS и Telegram Mini App."
  read -r -p "Домен игры (например, game.example.ru; если домена пока нет — Enter): " DOMAIN
  DOMAIN="${DOMAIN#https://}"
  DOMAIN="${DOMAIN#http://}"
  DOMAIN="${DOMAIN%%/*}"

  read -r -p "Имя Telegram-бота без @ [Brijclubbot]: " BOT_USERNAME
  BOT_USERNAME="${BOT_USERNAME:-Brijclubbot}"
  read -r -s -p "Токен Telegram-бота (Enter — пропустить, можно добавить позже): " BOT_TOKEN
  echo

  DB_PASSWORD="$(openssl rand -hex 32)"
  if [[ -n "$DOMAIN" ]]; then
    WEBAPP_URL="https://${DOMAIN}"
    printf 'DOMAIN=%s\nDB_PASSWORD=%s\nWEBAPP_URL=%s\nPORT=3000\nBOT_TOKEN=%s\nBOT_USERNAME=%s\n' \
      "$DOMAIN" "$DB_PASSWORD" "$WEBAPP_URL" "$BOT_TOKEN" "$BOT_USERNAME" > .env
    cat > Caddyfile <<CADDY
${DOMAIN} {
  encode zstd gzip
  reverse_proxy app:3000
}
CADDY
    echo "Домен указан. Caddy запросит HTTPS-сертификат автоматически, когда DNS будет направлен на этот VPS и порты 80/443 будут доступны."
  else
    WEBAPP_URL=""
    printf 'DOMAIN=\nDB_PASSWORD=%s\nWEBAPP_URL=\nPORT=3000\nBOT_TOKEN=%s\nBOT_USERNAME=%s\n' \
      "$DB_PASSWORD" "$BOT_TOKEN" "$BOT_USERNAME" > .env
    cat > Caddyfile <<'CADDY'
:80 {
  encode zstd gzip
  reverse_proxy app:3000
}
CADDY
    echo "Домен не указан: игра будет доступна по HTTP на IP-адресе VPS. Для Telegram Mini App позже понадобится домен с HTTPS."
  fi
  chmod 600 .env
fi

mkdir -p data backups
chmod 750 data backups

if [[ ! -f Caddyfile ]]; then
  if [[ -n "${DOMAIN:-}" ]]; then
    cat > Caddyfile <<CADDY
${DOMAIN} {
  encode zstd gzip
  reverse_proxy app:3000
}
CADDY
  else
    cat > Caddyfile <<'CADDY'
:80 {
  encode zstd gzip
  reverse_proxy app:3000
}
CADDY
  fi
fi

# Preserve any existing data. The installer never removes database volumes or data/.
echo "Проверяю сохранение старых игровых данных..."
if [[ -f data/game-state.json ]]; then
  echo "Найден data/game-state.json: при первом запуске он будет импортирован в пустую PostgreSQL."
else
  echo "ВНИМАНИЕ: data/game-state.json не найден. Если на Render есть профили/рейтинг/история, сначала перенеси этот файл и папку data/avatars сюда."
fi

echo "Запускаю Bridge Icon..."
docker compose up -d --build

echo
echo "Готово. Состояние контейнеров:"
docker compose ps

echo
echo "Локальная проверка:"
curl --fail --silent --show-error http://127.0.0.1:3000/health || true

echo
echo "Логи приложения: docker compose logs --tail=100 app"
echo "Резервная копия: bash deploy/backup.sh"
echo "Важно: не удаляй том postgres_data и не запускай docker compose down -v."
