# API flexycases

Базовый префикс: `/api`. Формат: JSON, UTF-8. Вход — по логину и паролю из `AUTH_USERNAME` / `AUTH_PASSWORD`; ролей нет.

- Идентификаторы — UUID v4 в виде строки.
- Даты и время — RFC 3339 в UTC, например `2026-12-23T01:15:42.123456Z`.
- `PUT` — полная замена редактируемых полей. Если `description`, `variables`, `items`, `caseIds` или `entries` не переданы, они считаются пустыми. Клиент должен присылать актуальную коллекцию целиком.
- Обычное тело запроса ограничено 4 MiB; восстановление — 64 MiB. Неизвестные поля JSON отклоняются (`DisallowUnknownFields`).
- Списки возвращаются без пагинации; поиск ограничивает количество результатов на тип.

## Аутентификация

Все эндпоинты, кроме `GET /api/health` и `/api/auth/*`, требуют сессионную cookie `flexycases_session`. Без неё API отвечает `401` с кодом `unauthorized`. Cookie подписанная, `HttpOnly`, `SameSite=Lax`; срок жизни задаёт `AUTH_SESSION_TTL_HOURS` (по умолчанию 168 часов). Смена `AUTH_PASSWORD` инвалидирует все старые сессии.

Страница входа доступна по `/login`. Если открыть `/` без сессии, сервер перенаправит на неё. Выход очищает cookie.

### `POST /api/auth/login`

Тело: `{"username":"admin","password":"..."}`. При успехе устанавливает cookie и возвращает:

```json
{"username": "admin"}
```

Неверные данные — `401` с `invalid_credentials`.

### `GET /api/auth/status`

Возвращает `{"authenticated": true, "username": "admin"}` или `{"authenticated": false}`. Доступен без входа.

### `POST /api/auth/logout`

Очищает cookie. Возвращает `204`.

## Резервные копии

### `GET /api/backup`

Возвращает JSON-файл (`Content-Disposition: attachment`) со всеми объектами библиотеки:

```json
{
  "format": "flexycases-backup",
  "version": 1,
  "exportedAt": "2026-12-23T14:00:00Z",
  "steps": [],
  "cases": [],
  "suites": [],
  "plans": [],
  "valueSets": []
}
```

В копию входят исходные ID, названия, описания, переменные, порядок элементов, вложенность и наборы значений. Производные счётчики и использование не сохраняются — они пересчитываются при восстановлении. Логин и сессия в файл не попадают.

### `POST /api/restore`

Принимает такой же JSON. Формат и версия проверяются, ссылки и циклы вложенности валидируются до удаления данных. Затем все узлы `Step`, `TestCase`, `TestSuite`, `TestPlan`, `ValueSet` атомарно заменяются содержимым копии. Ошибка валидации — `400`, текущие данные остаются нетронутыми. Успех:

```json
{
  "restored": {"steps": 4, "cases": 4, "suites": 1, "plans": 1, "valueSets": 3},
  "exportedAt": "2026-12-23T14:00:00Z"
}
```

## Ошибки

Единый конверт:

```json
{
  "error": {
    "code": "in_use",
    "message": "Шаг используется: тест-кейс «Успешный вход»",
    "field": "title",
    "details": ["тест-кейс «Успешный вход»"]
  }
}
```

`field` присутствует у ошибок валидации, `details` — у `in_use` и иногда у других ошибок.

| HTTP | code | Когда |
|---|---|---|
| 400 | `bad_request` | некорректный JSON, неизвестное поле, слишком большое тело |
| 401 | `invalid_credentials` | неверный логин или пароль при входе |
| 401 | `unauthorized` | нет или недействительна сессия |
| 400 | `validation_error` | пустое/длинное название, недопустимое имя переменной, превышен лимит |
| 400 | `invalid_reference` | ссылка на несуществующий объект, неизвестный тип элемента, цикл вложенности |
| 404 | `not_found` | объект не найден или неизвестный `/api/...` путь |
| 409 | `in_use` | удаление используемого шага, кейса, сьюта или набора значений |
| 422 | `render_error` | цикл в данных, превышение глубины 64 или 10 000 шагов при раскрытии |
| 500 | `internal_error` | неожиданная ошибка; подробности только в логах |
| 503 | — | `/api/health` при недоступной Neo4j |

## Объекты

### Step

```json
{
  "id": "0f4d92f0-8e49-4af4-9f3c-1b80b42707c4",
  "title": "Открыть страницу входа",
  "description": "Старт сценария авторизации",
  "body": "Открыть {{base_url}}/login",
  "expected": "Открывается форма входа с полями логина и пароля.",
  "usageCount": 2,
  "usages": [
    {
      "id": "c44dc38c-25a2-4f1d-b7d1-3f3764e87fc0",
      "title": "Успешный вход",
      "description": "...",
      "stepCount": 2,
      "nestedCount": 0,
      "itemCount": 2,
      "updatedAt": "2026-12-23T01:16:00Z"
    }
  ],
  "createdAt": "2026-12-23T01:15:00Z",
  "updatedAt": "2026-12-23T01:15:00Z"
}
```

- `body` — действие шага, `expected` — ожидаемое поведение. Оба поля могут быть пустыми и поддерживают `{{переменные}}`.
- `usageCount` — число **различных** тест-кейсов, которые содержат шаг; повторное включение шага в один кейс не увеличивает счётчик.
- `usages` заполняется только в `GET /steps/{id}` (в списках и поиске опускается).
- Внутри `items` тест-кейса шаг представлен сокращённо: `id`, `title`, `description`, `body`, `expected`.

### CaseItem

```json
{
  "type": "case",
  "refId": "e52f7da5-69d8-4433-a6e0-87436b1a2f8f",
  "case": {
    "id": "e52f7da5-69d8-4433-a6e0-87436b1a2f8f",
    "title": "Товар в корзине",
    "description": "...",
    "stepCount": 3,
    "nestedCount": 0,
    "itemCount": 3,
    "updatedAt": "2026-12-23T01:16:00Z"
  }
}
```

У шагового элемента вместо `case` будет `step`:

```json
{
  "type": "step",
  "refId": "0f4d92f0-...",
  "step": {
    "id": "0f4d92f0-...",
    "title": "Открыть страницу входа",
    "description": "...",
    "body": "Открыть {{base_url}}/login",
    "expected": "Открывается форма входа с полями логина и пароля."
  }
}
```

### Case

```json
{
  "id": "...",
  "title": "Оформление заказа",
  "description": "Вложенный сценарий: вход, корзина и подтверждение заказа.",
  "variables": {
    "login": "demo.user@example.test"
  },
  "dedupeRepeated": false,
  "items": ["..."],
  "stepCount": 1,
  "nestedCount": 2,
  "itemCount": 3,
  "createdAt": "...",
  "updatedAt": "..."
}
```

### Suite

```json
{
  "id": "...",
  "title": "Демо · Смоук заказа",
  "description": "Авторизация и полный путь заказа.",
  "variables": {
    "base_url": "https://shop.example.test"
  },
  "cases": [
    {
      "id": "...",
      "title": "Успешный вход",
      "description": "...",
      "stepCount": 2,
      "nestedCount": 0,
      "itemCount": 2,
      "updatedAt": "..."
    }
  ],
  "caseCount": 1,
  "createdAt": "...",
  "updatedAt": "..."
}
```

`cases` — упорядоченный список; один кейс может встречаться несколько раз.

### Plan

```json
{
  "id": "...",
  "title": "Демо · Регресс перед релизом",
  "description": "...",
  "variables": {
    "env": "stage"
  },
  "entries": [
    {
      "type": "suite",
      "refId": "...",
      "suite": {
        "id": "...",
        "title": "Демо · Смоук заказа",
        "description": "...",
        "caseCount": 3,
        "planCount": 1,
        "updatedAt": "..."
      }
    },
    {
      "type": "case",
      "refId": "...",
      "case": {
        "id": "...",
        "title": "Товар в корзине",
        "description": "...",
        "stepCount": 3,
        "nestedCount": 0,
        "itemCount": 3,
        "updatedAt": "..."
      }
    }
  ],
  "entryCount": 2,
  "caseCount": 4,
  "createdAt": "...",
  "updatedAt": "..."
}
```

`caseCount` — число кейсов после раскрытия сьютов, с учётом повторений. Списки планов возвращают `PlanSummary` без `variables` и `entries`.

### ValueSet

```json
{
  "id": "...",
  "title": "Роли",
  "description": "Роли пользователей для проверки сценария",
  "values": ["суперадмин", "админ", "аналитик"],
  "createdAt": "...",
  "updatedAt": "..."
}
```

Значения набора — строки. Имя переменной задаётся не в наборе, а в кейсе, сьюте или плане. Значение такой переменной ссылается на набор токеном `{{@set:<id>}}`.

## Health и статистика

### `GET /api/health`

Проверяет соединение с Neo4j запросом `RETURN 1`.

```json
{
  "status": "ok",
  "database": "ok",
  "version": "dev"
}
```

При недоступной БД — `503`:

```json
{
  "status": "degraded",
  "database": "unavailable",
  "version": "dev"
}
```

### `GET /api/stats`

```json
{
  "steps": 7,
  "cases": 4,
  "suites": 1,
  "plans": 1
}
```

Счётчики независимы: если тест-планов нет, `plans` равен `0`, а остальные значения остаются фактическими.

## Поиск

### `GET /api/search?q=&limit=`

Нечёткий поиск по всем типам. `limit` — максимум результатов **на каждый тип**; по умолчанию 20, максимум 100. Пустой `q` возвращает первые `limit` объектов, отсортированных по `updatedAt`.

```json
{
  "steps": ["..."],
  "cases": ["..."],
  "suites": ["..."],
  "plans": ["..."]
}
```

- Шаги ищутся по `title`, `id`, `body` (действию), `expected` (ожидаемому поведению), `description`.
- Кейсы, сьюты и планы — по `title`, `id`, `description`.
- Ранжирование: точное совпадение, префикс, подстрока, затем subsequence с бонусами за последовательные символы и границы слов.
- Результаты одного типа отсортированы по релевантности, при равенстве — по `updatedAt` (новые выше).

## Шаги

### `GET /api/steps?q=`

Возвращает все шаги (или отфильтрованные по `q`) с `usageCount`, отсортированные по релевантности при поиске или по `updatedAt` без запроса.

### `POST /api/steps`

```bash
curl -sS -X POST http://localhost:8080/api/steps \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Открыть страницу входа",
    "description": "Старт сценария",
    "body": "Открыть {{base_url}}/login",
    "expected": "Открывается форма входа с полями логина и пароля."
  }'
```

Ответ `201`, заголовок `Location: /api/steps/{id}`.

### `GET /api/steps/{id}`

Полный шаг с `usages`. `404`, если не найден.

### `PUT /api/steps/{id}`

Тело как у `POST`. Заменяет `title`, `description`, `body` (действие) и `expected` (ожидаемое поведение), обновляет `updatedAt`. Все кейсы видят новое содержимое.

### `DELETE /api/steps/{id}`

- `204` — удалён.
- `409 in_use` — используется в тест-кейсах; `details` содержит подписи кейсов.

## Тест-кейсы

### `GET /api/cases?q=`

Список `CaseSummary`, отсортированный по релевантности или `updatedAt`.

### `POST /api/cases`

```json
{
  "title": "Оформление заказа",
  "description": "Вложенный сценарий",
  "variables": {
    "expected_message": "Заказ оформлен"
  },
  "dedupeRepeated": false,
  "items": [
    { "type": "case", "refId": "…" },
    { "type": "step", "refId": "…" }
  ]
}
```

- `type`: `step` или `case`.
- `refId`: ID существующего объекта; ссылки проверяются.
- Вложенный кейс не может создать цикл.
- `items` необязателен при создании.
- `dedupeRepeated` (по умолчанию `false`) включает схлопывание общих вложенных шагов и кейсов в разных ветках: остаётся первое вхождение.
- Ответ `201`, `Location: /api/cases/{id}`.

### `GET /api/cases/{id}`

Полный кейс с `items`, обогащёнными шагами и summary вложенных кейсов, а также счётчиками.

### `GET /api/cases/{id}/render`

Раскрывает кейс с его собственными переменными и переменными вложенных кейсов. Read-only; используется редактором кейса для inline-раскрытия вложенных кейсов.

Пример (сокращён):

```json
{
  "id": "…",
  "title": "Оформление заказа",
  "scope": { "env": "caseA", "caseOnly": "CA" },
  "items": [
    {
      "type": "step",
      "step": {
        "id": "…",
        "title": "Открыть страницу",
        "body": "{{env}}",
        "expected": "{{caseOnly}}",
        "renderedTitle": "Открыть страницу",
        "renderedBody": "caseA",
        "renderedExpected": "CA"
      }
    },
    {
      "type": "case",
      "case": {
        "id": "…",
        "title": "Вложенный кейс",
        "scope": { "…": "…" },
        "items": ["…"]
      }
    }
  ],
  "missingVariables": [],
  "cyclicVariables": []
}
```

В списке нет переменных сьюта и плана: это отдельный кейс, а не план. `scope` у вложенного кейса включает переменные родителя и собственные значения. Поля шагов и рекурсивная структура совпадают с `GET /api/plans/{id}/render`. Если в области есть наборы значений, в тексте используется первое значение, а все значения перечислены в `setVariables`.

### `PUT /api/cases/{id}`

Полная замена. Пример:

```json
{
  "title": "Оформление заказа",
  "description": "Обновлённое описание",
  "variables": {
    "env": "stage"
  },
  "items": [
    { "type": "step", "refId": "…" },
    { "type": "case", "refId": "…" }
  ]
}
```

Проверка цикла и запись выполняются в одной транзакции. При ошибке существующий кейс не меняется.

### `DELETE /api/cases/{id}`

- `204` — удалён.
- `409 in_use` — кейс вложен в другой кейс, входит в сьют или включён в план. `details` перечисляет ссылки.

## Тест-сьюты

### `GET /api/suites?q=`

Список `SuiteSummary` с `caseCount` и `planCount`.

### `POST /api/suites`

```json
{
  "title": "Смоук заказа",
  "description": "Авторизация и заказ",
  "variables": {
    "base_url": "https://shop.example.test"
  },
  "caseIds": ["…", "…"]
}
```

`caseIds` — упорядоченный список; дубликаты разрешены. Все ID должны существовать.

### `GET /api/suites/{id}`

Полный сьют: `variables`, `cases` (summary, в порядке), `caseCount`.

### `GET /api/suites/{id}/render`

Раскрывает кейсы сьюта в порядке сьюта с применением переменных сьюта. Read-only; используется редактором сьюта для inline-раскрытия кейсов.

Пример (сокращён):

```json
{
  "suite": { "id": "…", "title": "Смоук заказа" },
  "cases": [
    {
      "id": "…",
      "title": "Успешный вход",
      "scope": { "base_url": "https://shop.example.test", "env": "stage" },
      "suite": { "id": "…", "title": "Смоук заказа" },
      "items": ["…"]
    }
  ],
  "missingVariables": [],
  "cyclicVariables": []
}
```

`cases` — те же `RenderedCase`, что и в плане, но без `entryIndex` плана. Переменные кейса перекрывают переменные сьюта; план в этом режиме не участвует. Если сьют и кейс не задают значение, плейсхолдер остаётся и попадает в `missingVariables`. Наборы значений здесь используют первое значение, а все значения перечислены в `setVariables`.

### `PUT /api/suites/{id}`

Как `POST`, полная замена.

### `DELETE /api/suites/{id}`

- `204` — удалён.
- `409 in_use` — включён в тест-план.

## Тест-планы

### `GET /api/plans?q=`

Список `PlanSummary` с `entryCount` и `caseCount`.

### `POST /api/plans`

```json
{
  "title": "Регресс перед релизом",
  "description": "Смоук и отдельные проверки",
  "variables": {
    "env": "stage"
  },
  "entries": [
    { "type": "suite", "refId": "…" },
    { "type": "case", "refId": "…" }
  ]
}
```

- `type`: `suite` или `case`.
- `refId` должен существовать.
- `entries` — порядок выполнения; дубликаты разрешены.

### `GET /api/plans/{id}`

Полный план с `entries`. В каждом entry заполнено одно из полей `suite`/`case` — summary с ID и названием.

### `PUT /api/plans/{id}`

Полная замена.

### `DELETE /api/plans/{id}`

`204`. План удаляется всегда; объекты библиотеки не затрагиваются.

### `GET /api/plans/{id}/render`

Раскрывает план в документ выполнения. Это read-only операция, данные не изменяются.

Пример (сокращён):

```json
{
  "plan": {
    "id": "…",
    "title": "Демо · Регресс перед релизом"
  },
  "cases": [
    {
      "id": "…",
      "title": "Оформление заказа",
      "description": "Вложенный сценарий",
      "scope": {
        "base_url": "https://shop.example.test",
        "expected_message": "Заказ оформлен",
        "login": "demo.user@example.test"
      },
      "suite": {
        "id": "…",
        "title": "Демо · Смоук заказа"
      },
      "entryIndex": 0,
      "items": [
        {
          "type": "step",
          "step": {
            "id": "…",
            "title": "Открыть страницу входа",
            "body": "Открыть {{base_url}}/login",
            "expected": "Открывается форма входа с полями логина и пароля.",
            "renderedTitle": "Открыть страницу входа",
            "renderedBody": "Открыть https://shop.example.test/login",
            "renderedExpected": "Открывается форма входа с полями логина и пароля."
          }
        },
        {
          "type": "case",
          "case": {
            "id": "…",
            "title": "Успешный вход",
            "description": "…",
            "scope": { "…": "…" },
            "items": ["…"]
          }
        }
      ]
    }
  ],
  "missingVariables": [],
  "cyclicVariables": []
}
```

Поля ответа:

| Поле | Значение |
|---|---|
| `plan` | `id`, `title` исходного плана |
| `cases` | top-level кейсы в порядке выполнения; кейсы из сьюта помечены `suite`. Кейс с набором значений показывается один раз |
| `cases[].entryIndex` | индекс записи плана (с нуля), из которой получен top-level кейс. У кейсов одного сьюта он одинаковый; у вложенных кейсов отсутствует |
| `cases[].displayScope` | переменные для показа в блоке «Переменные»: у top-level кейса — вся эффективная область, у вложенного — только его собственные переменные. Унаследованные значения остаются в `scope` и участвуют в подстановке |
| `cases[].setVariables` | переменные из `displayScope`, значения которых пришли из наборов: `name`, `setId`, `setTitle`, `values`, `selected`. В тексте шагов используется `selected` |
| `cases[].scope` | полная эффективная область переменных, включая унаследованные значения |
| `scope` | итоговая карта переменных, видимая кейсу после применения приоритетов |
| `items[].step.renderedTitle/Body/Expected` | заголовок, действие и ожидаемое поведение после подстановки |
| `items[].step.body` / `expected` | исходные шаблоны до подстановки |
| `missingVariables` | плейсхолдеры без значения; они остаются в тексте как `{{name}}` |
| `cyclicVariables` | имена, сославшиеся друг на друга по кругу |

Вложенные кейсы рекурсивно остаются в `case.items[].case`. Глубина ограничена 64 уровнями, суммарное число раскрытых шагов — 10 000. При нарушении — `422 render_error`. Вложенный кейс не повторяет в `displayScope` переменные родителя: они доступны в `scope` и при подстановке.

По умолчанию повторы сохраняются: если один и тот же шаг или вложенный кейс встречается в разных ветках, он рендерится в каждом вхождении. Если у кейса включён `dedupeRepeated`, общие вложенные элементы в разных ветках схлопываются до первого вхождения.

Если значение переменной равно `{{@set:<id>}}`, план показывает кейс один раз: в `scope` находится первое значение набора, в `setVariables` — все значения. Подстановка в шаги и ожидания выполняется первым значением.

Если кейс в плане включён напрямую (entry `case`), переменные сьюта в его область не попадают, даже если этот же кейс входит в какой-то сьют. Переменные сьюта применяются только при раскрытии через entry `suite`.

## Наборы значений

### `GET /api/value-sets?q=`

Список наборов значений, отсортированный по `updatedAt`. `q` ищет по названию, описанию и ID.

### `POST /api/value-sets`

```json
{
  "title": "Роли",
  "description": "Роли пользователей для проверки сценария",
  "values": ["суперадмин", "админ", "аналитик"]
}
```

- `values` — непустой массив строк, до 100 значений; значение может быть пустым, но длина каждого — не более 20 000 символов.
- Ответ `201`, `Location: /api/value-sets/{id}`.

### `GET /api/value-sets/{id}`

Полный набор.

### `PUT /api/value-sets/{id}`

Полная замена `title`, `description` и `values`.

### `DELETE /api/value-sets/{id}`

- `204` — удалён.
- `409 in_use` — набор выбран в переменной кейса, сьюта или плана.

### Ссылка на набор в переменной

В `variables` любой области можно указать `{{@set:<id>}}` вместо значения. Это не обычная переменная: при раскрытии плана она использует первое значение набора, а полный список значений попадает в `setVariables`.

## Полный пример сценария

```bash
BASE=http://localhost:8080

STEP=$(curl -sS -X POST "$BASE/api/steps" -H 'Content-Type: application/json' \
  -d '{"title":"Открыть вход","body":"Открыть {{base_url}}/login","expected":"Открыта форма входа"}' | jq -r .id)

CASE=$(curl -sS -X POST "$BASE/api/cases" -H 'Content-Type: application/json' \
  -d "{\"title\":\"Вход\",\"variables\":{\"login\":\"demo\"},\"items\":[{\"type\":\"step\",\"refId\":\"$STEP\"}]}" | jq -r .id)

SUITE=$(curl -sS -X POST "$BASE/api/suites" -H 'Content-Type: application/json' \
  -d "{\"title\":\"Смоук\",\"variables\":{\"base_url\":\"https://shop.example.test\"},\"caseIds\":[\"$CASE\"]}" | jq -r .id)

PLAN=$(curl -sS -X POST "$BASE/api/plans" -H 'Content-Type: application/json' \
  -d "{\"title\":\"Регресс\",\"entries\":[{\"type\":\"suite\",\"refId\":\"$SUITE\"}]}" | jq -r .id)

curl -sS "$BASE/api/plans/$PLAN/render" | jq
```

## Ограничения полей

| Сущность | Поле | Лимит |
|---|---|---|
| все | `title` | 200 символов, обязателен |
| все | `description` | 20 000 символов |
| Step | `body` (действие) | 200 000 символов |
| Step | `expected` (ожидаемое поведение) | 20 000 символов |
| Case/Suite/Plan | `variables` | 200 переменных |
| переменная | имя | 100 символов, шаблон `^[\p{L}_][\p{L}\p{N}_.-]*$` |
| переменная | значение | 20 000 символов |
| Case | `items` | 500 элементов |
| Suite | `caseIds` | 500 элементов |
| Plan | `entries` | 500 элементов |
| запрос | тело | 4 MiB |

## CORS и безопасность

- CORS не включён: интерфейс и API отдаются с одного origin.
- API не предназначен для публичного доступа: аутентификации нет.
- CSP запрещает inline-скрипты и inline-стили; статика и шрифты локальные.
- Neo4j в Compose проброшена только на `127.0.0.1`.
