# Bridge Icon — Timeweb Cloud / Ubuntu 24.04

Для быстрой установки используйте `START-HERE-RU.txt` и скрипт `deploy/install-timeweb.sh`.

## Быстрый запуск

1. Загрузите ZIP на VPS Timeweb и распакуйте весь архив.
2. Перейдите в распакованную папку `bridge50` через SSH/консоль.
3. Выполните:

```bash
sudo bash deploy/install-timeweb.sh
```

Скрипт установит Docker и Docker Compose, создаст случайный пароль PostgreSQL,
предложит указать домен и токен Telegram-бота, настроит Caddy и запустит игру.
Если `.env` уже существует, скрипт не перезаписывает его.

## Домен и HTTPS

Для Telegram Mini App нужен домен с A-записью на IP VPS. Откройте входящие порты
80 и 443 в сетевых правилах Timeweb. Caddy автоматически получит HTTPS-сертификат,
когда DNS уже направлен на сервер. Если домен не указан, Caddy откроет игру по
HTTP на IP VPS; Telegram Mini App до настройки HTTPS работать не будет.

## Перенос игровых данных

До первого запуска положите экспорт с прежнего сервера в `data/game-state.json`,
а аватары — в `data/avatars/`. При пустой PostgreSQL приложение импортирует JSON
автоматически. Без этих файлов новая база начнётся с пустого состояния.

## Секреты

`BOT_TOKEN` — секрет Telegram-бота. Его нужно ввести в установщике или добавить
в `.env`. Не публикуйте `.env`. Секреты Render не могут быть восстановлены из этого
архива, если они не были включены в исходные файлы/экспорт.

## Обслуживание

```bash
docker compose ps
docker compose logs --tail=100 app
bash deploy/backup.sh
```

Не выполняйте `docker compose down -v`: эта команда удалит том базы PostgreSQL.
