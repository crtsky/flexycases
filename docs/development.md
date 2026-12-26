# Разработка и сопровождение

## Требования

- Go 1.27 (в `go.mod` указано `go 1.27.0`);
- Docker Engine и Docker Compose — для контейнерного запуска;
- Node.js 18+ — только для необязательных скриптов `scripts/*.mjs` (приложение от Node не зависит);
- Neo4j 5.26 — локально или в Docker.

## Запуск для разработки

```bash
cp .env.example .env
docker compose up -d --build
```

Приложение читает `PORT` (по умолчанию 8080), `NEO4J_URI` (по умолчанию `bolt://localhost:7687` для локального запуска), `NEO4J_USER`, `NEO4J_PASSWORD`, `NEO4J_DATABASE`, а также обязательные `AUTH_USERNAME`/`AUTH_PASSWORD` и необязательный `AUTH_SESSION_TTL_HOURS`. В Compose адрес Neo4j — `bolt://neo4j:7687`; наружу порты Neo4j не публикуются. При старте приложение ждёт Neo4j до `DB_WAIT_TIMEOUT` (90s по умолчанию) и идемпотентно создаёт constraints.

### Запуск Go-процесса вне контейнера

Для `go run` нужна отдельная Neo4j, доступная с хоста по Bolt: встроенная в Compose база порт наружу не открывает. Пример:

```bash
NEO4J_URI=bolt://localhost:7687 \
NEO4J_USER=neo4j \
NEO4J_PASSWORD=flexycases-dev \
AUTH_USERNAME=admin \
AUTH_PASSWORD=change-me-now \
go run ./cmd/flexycases
```

Для обычной разработки используйте контейнерный запуск.

### Пересборка после правок фронтенда

Файлы `internal/web/static/**` встроены в бинарник через `go:embed`. После изменения CSS/JS:

```bash
go run ./cmd/flexycases        # локально
# или
# Базовые образы и Neo4j по умолчанию идут через mirror.gcr.io/library; переопределяется IMAGE_REGISTRY в .env.
# Dockerfile совместим и с legacy-сборщиком без buildx/BuildKit.
docker compose up -d --build   # в контейнере
```

Отдельного `npm run build` нет. Шрифты и иконки не требуют сети.

## Карта кода

```text
cmd/flexycases/main.go
  run()                 конфигурация → драйвер → ожидание БД → HTTP → graceful shutdown
  waitForDatabase()     retry Init с контекстом и таймаутом

internal/config
  Load()                порт, Bolt URI, пользователь, пароль, таймауты

internal/auth
  auth.go               проверка пароля, HMAC-сессия, срок действия

internal/api
  server.go             Server, маршруты, decodeJSON, fail(), middleware, CSP
  auth.go               login/logout/status, middleware и cookie
  backup.go             GET /api/backup и POST /api/restore
  handlers.go           CRUD-обработчики, поиск, health, render, input-типы

internal/store
  store.go              Store, Init constraints, Ping, транзакционные helper'ы
  steps.go              List/Get/Create/Update/Delete шагов, usage-выборки
  cases.go              List/Get/Create/Update/Delete кейсов, замена items
  suites.go             CRUD сьютов, порядок caseIds
  plans.go              CRUD планов, порядок entries, summary
  value_sets.go         CRUD наборов значений, поиск и защита от удаления используемого набора
  refs.go               загрузка ссылок, validateCaseItems, createsCycle()
  backup.go             экспорт и атомарное восстановление всей библиотеки
  stats.go              счётчики дашборда

internal/render
  RenderPlan()          раскрытие плана, рекурсия по кейсам, лимиты
  RenderCase()          раскрытие отдельного кейса с его переменными
  RenderSuite()         раскрытие кейсов сьюта с переменными сьюта
  valueSet*()           список значений наборов и первое значение для подстановки
  renderCase()          область переменных, вложенные элементы
  collectPlanIssues()   агрегация missing/cycles

internal/variables
  Resolve()             подстановка, рекурсивные значения, missing/cycles
  Extract()             список имён в порядке появления
  ValidName()           шаблон имени

internal/search
  Steps/Cases/Suites/Plans()  фильтрация и сортировка по релевантности

internal/fuzzy
  Score()               exact → prefix → substring → subsequence

internal/validate
  Title/Description/Body/Variables/Items/Entries()  лимиты и нормализация

internal/model
  Step, Case, CaseItem, Suite, Plan, PlanEntry, RenderedPlan, …  JSON-контракт

internal/web
  embed.go              go:embed static
  static/index.html     оболочка, SVG-спрайт, сайдбар
  static/css/app.css    компоненты и адаптивность
  static/js/api.js      fetch-клиент, ApiError, обработка 401 и backup/restore
  static/js/login.js    страница входа
  static/js/settings-page.js «Настройки»: данные (скачивание/восстановление) и тема
  static/js/ui.js       escape, icons, палитра, модалки, тосты, createSaver
  static/js/components.js  переменные, save state, drag sort, summary
  static/js/routes.js   hash-роутинг, back-links
  static/js/session.js  текущий автосейвер
  static/js/main.js     boot, router, dashboard, списки, create-диалог
  static/js/editor-*.js редакторы шага, кейса, сьюта, плана
  static/js/plan-content.js общий рендер раскрытых шагов, кейсов и областей переменных
  static/js/inline-expansion.js inline-раскрытие для редакторов кейса и сьюта: состояние, stale, refresh
  static/js/tfs-export.js  TFS CSV: диалог параметров, разворот вложенных кейсов, скачивание
  static/js/editor-value-set.js раздел «Наборы значений»: список и редактор
  static/js/value-set-picker.js окно выбора набора с поиском и быстрым созданием
  static/js/theme.js   переключение цветовых тем и сохранение выбора
  static/js/theme-init.js применение темы до загрузки CSS
  static/js/plan-preview.js полный предпросмотр: группировка и раскрытие сьютов/кейсов
```

### Поток запроса

1. `main.go` создаёт `store.Store`, `render.Renderer`, `api.Server`.
2. `api.Server.Handler()` собирает `http.ServeMux` с method-паттернами Go 1.22+.
3. Middleware: логирование → recover → security headers → handler.
4. Handler декодирует JSON с ограничением размера и запретом неизвестных полей.
5. Валидация в `validate`.
6. Store выполняет Cypher; ошибки домена возвращаются типизированно.
7. `fail()` преобразует ошибку в JSON; тело и код стабильны.
8. Render-эндпоинты плана, кейса и сьюта используют `internal/render` и `internal/variables`, не меняя БД; `RenderPlan` показывает кейс один раз и перечисляет значения наборов в `setVariables`.

### Транзакции

- `executeRead`/`executeWrite` — обёртки над `Session.ExecuteRead`/`ExecuteWrite` с одним `DatabaseName`.
- Все операции с порядком (`items`, `caseIds`, `entries`) удаляют старые связи и создают новые в одной write-транзакции.
- Проверка ацикличности и запись кейса — в одной транзакции.
- `GetCase`, `GetSuite`, `GetPlan`, `GetStep` выполняют дополнительные запросы для обогащения (counts, вложенные summary).

### Neo4j-схема

Constraints создаются в `Store.Init`. Связи отмечены `position` и читаются с `ORDER BY r.position`. При изменении схемы не забудьте обновить:

- комментарий в начале `internal/store/store.go`;
- `docs/architecture.md` (диаграмма и инварианты);
- `docs/api.md` (если меняется JSON);
- тесты и smoke-сценарий.

## Тесты

```bash
go test ./...
go vet ./...
```

Что покрыто unit-тестами:

- `internal/fuzzy` — порядок exact/prefix/substring/subsequence, регистр, кириллица, ID;
- `internal/variables` — приоритет, рекурсивные значения, missing, циклы, extracted names, валидность имён;
- `internal/store/refs_test.go` — self/indirect/deep циклы и отсутствие ложного цикла при повторном использовании;
- `internal/render` — приоритет plan → suite → case, вложенный scope, отсутствие suite у прямого кейса, обнаружение цикла при рендере, подстановка переменных в ожидаемое поведение, `entryIndex` для группировки в UI, локальные скоупы в `RenderCase`/`RenderSuite`, список `setVariables`, `displayScope` для показа только собственных переменных вложенного кейса, сохранение повторных шагов/кейсов по умолчанию и схлопывание по флагу `dedupeRepeated`, первое значение набора в тексте плана;
- `internal/search` — приоритет совпадения по названию, поиск по ID, поиск по ожидаемому поведению, пустой запрос, отсутствие результатов;
- `internal/validate` — пустые/длинные названия, лимиты коллекций, лимит ожидаемого поведения, имена и значения переменных;
- `internal/api` — маршруты не конфликтуют, неизвестный `/api/...` отдаёт JSON 404, вход/сессия/защита корня;
- `internal/auth` — кредиты, срок и подпись сессии, инвалидация при смене пароля.

Интеграционная проверка API:

```bash
AUTH_USERNAME=admin AUTH_PASSWORD=change-me-now BASE_URL=http://localhost:8080 node scripts/smoke.mjs
```

Скрипт входит через `scripts/test-auth.mjs` и использует `AUTH_USERNAME`/`AUTH_PASSWORD`, затем создаёт данные, проверяет сценарии и удаляет их. Для сохранения данных:

```bash
KEEP=1 AUTH_USERNAME=admin AUTH_PASSWORD=change-me-now BASE_URL=http://localhost:8080 node scripts/smoke.mjs
```

Демо-библиотека для ручной проверки:

```bash
AUTH_USERNAME=admin AUTH_PASSWORD=change-me-now BASE_URL=http://localhost:8080 node scripts/demo.mjs
```

### Ручные проверки UI

Чек-лист:

0. Открыть `/` без сессии — редирект на `/login`; войти, проверить имя пользователя и «Выйти»; закрыть вкладку и вернуться — сессия сохраняется; `#/settings` — пункт «Данные», скачать резервную копию и восстановить её с подтверждением.

1. `/#/steps` — создание шага, поля «Действие» и «Ожидаемое поведение», поиск по обоим текстам, обновление, использование в кейсах.
2. `/#/cases` — создание кейса, добавление шага через палитру, inline-создание шага по введённому названию.
3. Редактор кейса: добавление вложенного кейса, открытие его по заголовку, раскрытие вложенного кейса inline с учётом переменных родителя, кнопка «Обновить» после изменения переменных, возврат по ссылке «Назад», перетаскивание и стрелки, удаление.
4. Переменные: add/remove/rename, подсветка ошибок, сохранение, предпросмотр плана (включая ожидаемое поведение).
5. Автосейв: статус в шапке, `Ctrl+S`, попытка ухода при ошибке, `beforeunload` при закрытии вкладки.
6. `Ctrl+K` — глобальный быстрый переход, поиск по ID.
7. Удаление используемого шага/кейса/сьюта — уведомление и текст `409`.
8. Глубоко вложенные кейсы — открытие, возвраты, рендер.
9. Редактор сьюта: кнопка «Раскрыть» показывает кейс внутри карточки блоком предпросмотра с учётом переменных сьюта, кнопка «Шаги» — только плоский список шагов. Верхний preview-блок не сворачивается по заголовку — только кнопкой карточки; вложенные кейсы остаются раскрываемыми. После изменения переменных появляется «Обновить».
10. Редактор плана: кнопка «Раскрыть» показывает содержимое сьюта/кейса внутри той же карточки блоком предпросмотра, без перехода; повторное нажатие сворачивает; кнопка не меняет hash. Рядом кнопка «Шаги» — плоский нумерованный список шагов с учётом вложенности, без заголовков кейсов и переменных. В шагах действие и ожидаемое поведение — две колонки. У кейсов внутри раскрытого сьюта и у вложенных кейсов внутри раскрытого кейса есть ссылки на редактор. Предпросмотр: сьюты/кейсы свёрнуты, раскрываются по одному, есть «Развернуть всё»/«Свернуть всё».
11. Наборы значений: раздел, создание с вводом значений по строкам, редактирование/удаление, выбор набора в переменной через окно с поиском, быстрое создание из окна; в плане один кейс и список значений наборов в переменных.
12. Настройки: разделы «Данные» и «Тема»; 12 тем, сохранение выбора, отсутствие вспышки при перезагрузке; «Наборы значений» в боковой панели сразу после «Шаги»; подсказок о стеке и переменных внизу панели нет.
13. Экспорт в TFS из редакторов кейса и сьюта: диалог, обязательный Assigned To, запоминание Area Path/State, CSV с действием/ожиданием, разворачивание вложенных кейсов, предупреждения о переменных и одинаковых названиях, скачивание файла.
14. Карточки и пустые состояния при поиске и пустой библиотеке.
15. Обзор: счётчики шагов, кейсов, сьютов и планов совпадают с API, даже если тест-планов нет.
16. План: вложенные кейсы не повторяют переменные родителя в блоке «Переменные», повторные шаги/кейсы сохраняются по умолчанию, а переключатель в панели переменных кейса включает схлопывание, номера шагов подписаны «Шаг N».
17. Списки шагов, кейсов, сьютов, планов и наборов значений: переключатель «Карточки / Компактно», строки со статистикой, сохранение выбора.

## Соглашения

- Комментарии к пакетам и экспортируемым функциям — на английском, в стиле Go doc; пользовательские сообщения API/UI — на русском.
- Все новые JSON-поля нужно добавлять в `internal/model` и документировать в `docs/api.md`.
- SQL/Cypher-параметры передаются только через map; конкатенация пользовательских строк в запросы запрещена.
- Пользовательский ввод в браузере экранируется через `esc` / `highlightVariables` / `highlightUnresolved`; сырой `innerHTML` с небэкендными строками не используется.
- Автосохранение должно оставаться последовательным: не запускайте `PUT` параллельно в обход `createSaver`.
- Не добавляйте `style="..."`, `onclick="..."` и inline-обработчики: CSP это заблокирует.
- Для новых UI-действий используйте `data-action` / `data-item-action` и делегирование.

## Переменные и расширение

### Добавить новую переменную в UI-редактор

1. Импортируйте `variablesToRows`, `variablesFromRows`, `mountVariablesPanel` из `components.js`.
2. Добавьте массив `state.vars`.
3. В `save()` сериализуйте: `const {variables, errors} = variablesFromRows(state.vars)`.
4. Смонтируйте: `mountVariablesPanel(root.querySelector('[data-variables-mount]'), state.vars, () => saver.markDirty())`.
5. Для нового уровня приоритета добавьте область в `render.Renderer` в правильном порядке и обновите тесты/документацию.

### Изменить рендер

- `internal/render/render.go` — единственное место, где определяется порядок областей.
- При новых полях в `RenderedCase`/`RenderedStep` обновите `plan-preview.js`. Ожидаемое поведение шага уже проходит путь: `StepSummary.Expected` → `Step.Expected` → `RenderedStep.RenderedExpected`.
- Лимиты `MaxDepth`/`MaxSteps` задокументированы; увеличение требует оценки памяти.

### Изменить поиск

- `internal/fuzzy/fuzzy.go` — только скоринг.
- `internal/search/search.go` — какие поля участвуют и как объединяются.
- API-контракт `/api/search` не изменится.

## Контейнер

```dockerfile
FROM golang:1.27-alpine AS build
...
RUN CGO_ENABLED=0 GOOS=linux go build ... ./cmd/flexycases
FROM alpine:3.22
...
```

- `.dockerignore` исключает `.git`, `.env`, `node_modules`, `tmp`, `bin`.
- Пользователь `app` не root.
- Healthcheck использует `/api/health`; health app проверяет Neo4j.
- Neo4j имеет собственный healthcheck: `wget` проверяет HTTP-порт `7474`. `cypher-shell` в healthcheck не используется: на JVM он стартует около 14 секунд и не укладывается в timeout; готовность Bolt дополнительно проверяет `Store.Init` приложения.
- `docker compose` задаёт `depends_on: condition: service_healthy`.

## Отладка

```bash
docker compose logs -f app
docker compose logs -f neo4j
docker compose exec neo4j cypher-shell -u neo4j -p "$NEO4J_PASSWORD" \
  'MATCH (n) RETURN labels(n) AS labels, count(*) AS count ORDER BY count DESC'
```

Типичные проблемы:

| Симптом | Причина | Решение |
|---|---|---|
| app перезапускается с `neo4j is not ready` | пароль/URI/база или медленный старт | сверить `.env`, увеличить `DB_WAIT_TIMEOUT`, смотреть логи Neo4j |
| `/api/health` = 503 | Neo4j недоступна | `docker compose ps`, лог neo4j, память |
| `401`/ошибка драйвера | пароль не совпадает с `NEO4J_AUTH` | задать тот же `NEO4J_PASSWORD` или очистить `./data/neo4j` |
| браузер не загружает CSS/JS | старый образ/кэш | `docker compose up -d --build`, жёсткое обновление |
| палитра пуста | поиск ничего не нашёл | создать элемент inline или проверить `/api/search?q=` |
| сохранение зависло | ошибка в БД | смотреть статус редактора, логи app; `Ctrl+S` повторит запрос |

### Особенности CSP

`Content-Security-Policy` запрещает `unsafe-inline`. Если добавляете сторонний шрифт/скрипт/иконку — разместите локально и обновите директивы в `internal/api/server.go`. Все SVG-иконки — один inline-спрайт в `index.html`, интерактив — через `addEventListener`.

## Безопасность

- Не выставляйте приложение в интернет без reverse proxy с аутентификацией: ролей нет.
- Пароль Neo4j не должен попадать в репозиторий; `.env` в `.gitignore`.
- Порты Neo4j в Compose привязаны к `127.0.0.1`.
- Запросы параметризованы; идентификаторы не подставляются в Cypher.
- Ответы API не содержат внутренних сообщений БД.
- CORS отсутствует; это допустимо, пока UI и API на одном origin.

## Известные технические долги

- Нет оптимистической блокировки при параллельном редактировании.
- Нет интеграционных тестов, автоматически поднимающих Neo4j (сейчас — скриптовый smoke).
- Нет скриншотных/Playwright-тестов в репозитории; UI проверяется вручную.
- Поиск в памяти и без пагинации.
- Нет истории версий/запусков.
- Ошибки `render_error` при 422 показывают технический текст; для пользователя можно добавить более дружелюбные сообщения.
