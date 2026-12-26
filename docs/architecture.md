# Архитектура flexycases

Документ описывает техническую часть: графовую модель, транзакции, алгоритм раскрытия плана, приоритет переменных, сборку и развёртывание. Диаграммы выполнены в Mermaid и рендерятся в GitHub/GitLab и большинстве Markdown-просмотрщиков.

## 1. Контекст и границы системы

```mermaid
flowchart LR
    U["Пользователь<br/>тестировщик / автор тест-дизайна"] -->|"браузер"| B["Одностраничный интерфейс<br/>HTML + CSS + ES-модули"]
    B -->|"HTTP /api, JSON"| A["Go-приложение<br/>API + встроенная статика"]
    A -->|"Bolt"| N[("Neo4j 5.26 Community")]
    O["Оператор"] -->|"docker compose, healthcheck"| D["Docker Compose"]
    D --> A
    D --> N
```

В текущей итерации нет внешнего identity-provider, очередей, фоновых воркеров и объектного хранилища. Авторизация и роли сознательно отсутствуют по условию задачи; интерфейс и API рассчитаны на доверенный контур.

## 2. Контейнеры

```mermaid
flowchart TB
    subgraph Browser["Браузер"]
        direction TB
        markup["index.html<br/>иконки, ссылки, контейнер приложения"]
        css["app.css<br/>дизайн-токены и компоненты"]
        js["ES-модули<br/>router, views, editors, UI"]
        markup --> css
        markup --> js
    end

    subgraph App["flexycases: Go-бинарник"]
        direction TB
        http["net/http<br/>ServeMux, middleware"]
        api["internal/api<br/>JSON-контракт"]
        render["internal/render<br/>раскрытие плана, кейса, сьюта"]
        store["internal/store<br/>транзакции и Cypher"]
        search["internal/search + fuzzy<br/>ранжирование"]
        vars["internal/variables<br/>подстановка"]
        static["go:embed static"]
        http --> api
        api --> store
        api --> render
        api --> search
        api --> vars
        api --> static
        render --> store
        render --> vars
    end

    Neo[("Neo4j<br/>./data/neo4j")]

    js -->|"fetch /api"| http
    store -->|"neo4j-go-driver"| Neo
```

Один Go-процесс совмещает API и статику. Это упрощает CORS, деплой и проверки: браузер всегда работает с одним origin, а обратная прокси-схема не требуется.

## 3. Компоненты бэкенда

| Пакет | Ответственность |
|---|---|
| `cmd/flexycases` | загрузка конфигурации, ожидание Neo4j, HTTP-сервер, graceful shutdown |
| `internal/config` | переменные окружения и таймауты |
| `internal/api` | маршруты, декодирование JSON, ошибки, CSP и security headers |
| `internal/auth` | одно-пользовательская проверка пароля и подписанные сессионные cookie |
| `internal/store` | Cypher-запросы, ограничения уникальности, проверки ссылок и циклов |
| `internal/render` | рекурсивное раскрытие плана, кейса и сьюта, области видимости переменных |
| `internal/variables` | поиск `{{var}}`, рекурсивная подстановка, обнаружение циклов |
| `internal/search` | ранжирование сущностей по полям |
| `internal/fuzzy` | subsequence-матчинг в духе Obsidian quick switcher |
| `internal/validate` | лимиты, проверка названий и карт переменных |
| `internal/model` | доменные типы и публичный JSON-контракт |
| `internal/web` | встраивание `static/` через `go:embed` |

Код не использует ORM и не скрывает Cypher за универсальным репозиторием. Это осознанное решение: графовая модель небольшая, а запросы проверок и порядка критичны для корректности.

## 4. Графовая модель

```mermaid
flowchart LR
    Step["Step<br/>id, title, description, body (действие),<br/>expected (ожидаемое поведение),<br/>createdAt, updatedAt"]
    Case["TestCase<br/>id, title, description,<br/>variables, createdAt, updatedAt"]
    CaseNested["TestCase<br/>(вложенный)"]
    Suite["TestSuite<br/>id, title, description,<br/>variables, createdAt, updatedAt"]
    Plan["TestPlan<br/>id, title, description,<br/>variables, createdAt, updatedAt"]
    Values["ValueSet<br/>id, title, description,<br/>values, createdAt, updatedAt"]

    Case -->|"CONTAINS {position}"| Step
    Case -->|"INCLUDES_CASE {position}"| CaseNested
    Suite -->|"CONTAINS_CASE {position}"| Case
    Plan -->|"CONTAINS_SUITE {position}"| Suite
    Plan -->|"CONTAINS_CASE {position}"| Case
```

### Узлы

- **Step** — атомарная переиспользуемая единица: действие (`body`) и ожидаемое поведение (`expected`). Оба текста поддерживают `{{переменные}}`; заголовок и описание описывают шаг.
- **TestCase** — заголовок, описание, карта переменных и исходящие связи с шагами/кейсами.
- **TestSuite** — группа кейсов и собственный слой переменных.
- **TestPlan** — упорядоченный список сьютов и кейсов и базовый слой переменных.
- **ValueSet** — именованный список значений для переменной. Узел автономный; на него ссылаются значением `{{@set:<id>}}` в `variables` кейса, сьюта или плана.

### Связи

- `CONTAINS` — кейс содержит шаг.
- `INCLUDES_CASE` — кейс содержит другой кейс (вложенность).
- `CONTAINS_CASE` — сьют содержит кейс; план содержит кейс напрямую.
- `CONTAINS_SUITE` — план содержит сьют.
- `position` — целое число, нумерация с нуля. При каждом сохранении списка связи удаляются и создаются заново в одной транзакции.
- Связи не имеют собственных бизнес-ID. Повторное включение одного и того же шага/кейса создаёт отдельные связи с разными `position`; это поддерживает data-driven сценарии.

### Уникальность и индексы

При старте приложение идемпотентно создаёт ограничения уникальности:

```cypher
CREATE CONSTRAINT flexycases_step_id IF NOT EXISTS
FOR (n:Step) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT flexycases_case_id IF NOT EXISTS
FOR (n:TestCase) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT flexycases_suite_id IF NOT EXISTS
FOR (n:TestSuite) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT flexycases_plan_id IF NOT EXISTS
FOR (n:TestPlan) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT flexycases_valueset_id IF NOT EXISTS
FOR (n:ValueSet) REQUIRE n.id IS UNIQUE;
```

Узлы идентифицируются UUID v4, сгенерированными в приложении. Neo4j внутренние ID не являются частью API.

## 5. Инварианты

1. IDs уникальны в пределах своего label.
2. Все ссылки в `items`, `caseIds` и `entries` указывают на существующие узлы нужного типа.
3. Граф `INCLUDES_CASE` ацикличен.
4. `position` в одном списке не обязана быть плотной, но при записи всегда идёт `0..n-1`; чтение сортирует по `position`.
5. Удаление шага запрещено при наличии входящих `CONTAINS`.
6. Удаление кейса запрещено при входящих `INCLUDES_CASE`, `CONTAINS_CASE` (сьют) и `CONTAINS_CASE` (план).
7. Удаление сьюта запрещено при входящих `CONTAINS_SUITE`.
8. Переменные — строковые пары; имя проверяется регулярным выражением, значение может быть пустым.
9. Переменные кейса, сьюта и плана хранятся в JSON-строке свойства `variables`. Это выбранный компромисс: карта читается и заменяется атомарно, не создавая отдельные узлы переменных.
10. Набор значений, на который ссылается переменная, удалять нельзя: проверка идёт по подстроке токена в JSON-строке `variables`.
11. В наборе от 1 до 100 значений; каждое значение — строка до 20 000 символов.

## 6. Сохранение тест-кейса

Сохранение — полная замена полей и списка элементов. Валидация ссылок и циклов и запись выполняются в одной write-транзакции.

```mermaid
sequenceDiagram
    autonumber
    participant UI as Браузер (редактор кейса)
    participant API as Go API
    participant Store as Store
    participant DB as Neo4j

    UI->>API: PUT /api/cases/{id}
    API->>API: JSON decode + лимиты + title/variables
    API->>Store: UpdateCase(id, fields, items)
    Store->>DB: BEGIN
    Store->>DB: проверить существование кейса
    Store->>DB: загрузить stepIDs, caseIDs, все связи INCLUDES_CASE
    Store->>Store: проверить ссылки
    Store->>Store: DFS: есть ли путь nested → current?
    alt ссылка отсутствует или найден цикл
        Store-->>API: InvalidError
        API-->>UI: 400 invalid_reference
    else всё корректно
        Store->>DB: SET title, description, variables, updatedAt
        Store->>DB: DELETE старых CONTAINS/INCLUDES_CASE
        Store->>DB: UNWIND + CREATE новых связей
        DB-->>Store: COMMIT
        Store->>DB: GetCase (enriched items)
        Store-->>API: полный кейс
        API-->>UI: 200 + JSON
    end
```

### Почему полная замена

- Редактор всё равно присылает актуальный порядок, поэтому отдельные операции `move`, `insert`, `remove` не уменьшают трафик, но увеличивают число гонок.
- Одна транзакция гарантирует, что старая и новая последовательности не смешаются.
- Для внешнего API это явно документировано: `PUT` заменяет массив. При необходимости частичных обновлений позже можно добавить `PATCH`.

### Проверка циклов

Цикл ищется в памяти по полному графу `INCLUDES_CASE`:

- при добавлении `current -> nested` проверяется, достижим ли `current` из `nested` в текущем графе;
- self-reference отклоняется сразу;
- повторное использование кейса в разных местах не является циклом;
- для каждого элемента списка выполняется отдельный DFS, общий граф читается один раз.

Такой подход не зависит от глубины и не требует `[*..64]` в Cypher. Граф кейсов небольшой; чтение всех связей при сохранении оправдано. При росте библиотеки проверку можно заменить на `shortestPath`/reachability-запрос с ограничением глубины.

## 7. Раскрытие плана, кейса и сьюта

```mermaid
flowchart TD
    Start["GET /api/plans/{id}/render"] --> LoadPlan["Загрузить план и его entries"]
    LoadPlan --> Next{"Следующий entry"}
    Next -->|"suite"| LoadSuite["Загрузить сьют, его cases и variables"]
    LoadSuite --> RenderCase["renderCase(caseID, scopes=[plan, suite])"]
    Next -->|"case"| RenderDirect["renderCase(caseID, scopes=[plan])"]
    RenderCase --> AppendCase["Добавить кейс в результат"]
    RenderDirect --> AppendCase
    AppendCase --> More{"Есть ещё entries?"}
    More -->|"да"| Next
    More -->|"нет"| Issues["Собрать missing/cyclic"]
    Issues --> Done["RenderedPlan"]

    subgraph CaseRender["renderCase"]
        direction TB
        Push["Добавить variables кейса в конец стека"]
        Items{"items кейса"}
        Items -->|"step"| Resolve["variables.Resolve(title, body, expected)"]
        Items -->|"case"| Rec{"Есть в stack?"}
        Rec -->|"да"| Cycle["ошибка ErrCycle"]
        Rec -->|"нет"| RecCall["renderCase(вложенный, scopes + текущие variables)"]
        Resolve --> NextItem["Следующий item"]
        RecCall --> NextItem
        NextItem --> Items
    end
```

Для локальных редакторов используются те же правила, но без плана:

```mermaid
flowchart LR
    CaseApi["GET /api/cases/{id}/render"] --> CaseScope["renderCase(id, scopes=[])"]
    SuiteApi["GET /api/suites/{id}/render"] --> SuiteScope["renderCase(id, scopes=[suite.variables])"]
    PlanApi["GET /api/plans/{id}/render"] --> PlanScope["RenderPlan: plan/suite/case scope"]
```

- `RenderCase` — отдельный кейс: видны только его переменные и переменные вложенных кейсов.
- `RenderSuite` — кейсы сьюта: к переменным кейса добавляются переменные сьюта; план не участвует.
- `RenderPlan` — полный план: к переменным сьюта добавляются переменные плана. Значения-ссылки на наборы показывают кейс один раз: в тексте используется первое значение, а все значения перечислены в `setVariables`.
- `RenderCase`/`RenderSuite` также используют первое значение и возвращают `setVariables`; план и редакторы показывают один и тот же список значений. Поле `displayScope` содержит только собственные переменные вложенного кейса (у top-level — всю область), поэтому унаследованные значения не дублируются в UI. Повторные ссылки на шаг/вложенный кейс в разных ветках по умолчанию сохраняются. Если у кейса включён `dedupeRepeated`, ветве-локальный seen-набор схлопывает общие вложенные элементы до первого вхождения; флаг наследуется вниз по раскрытию.

### Области видимости

`scopes` передаётся от низшего приоритета к высшему:

```text
[plan.variables, suite.variables, outerCase.variables, ..., innerCase.variables]
```

При каждом входе в кейс его `variables` добавляются в конец, поэтому более внутренний кейс перекрывает внешний. Для прямого кейса в плане сьюта в стеке нет.

`variables.Resolve`:

1. Объединяет карты слева направо.
2. Находит `{{name}}`.
3. Если имени нет — оставляет `{{name}}` и добавляет в `missing`.
4. Если значение содержит вложенные `{{...}}`, рекурсивно раскрывает его.
5. При повторном входе в имя в текущей цепочке фиксирует цикл и оставляет плейсхолдер.
6. Уникальные missing/cycles собираются на уровне шага, кейса и всего результата (плана, сьюта или отдельного кейса); они учитывают title, body и expected.

Ограничения:

- глубина рекурсии — 64;
- общее число раскрытых шагов — 10 000;
- эти ограничения превращают повреждённый/чрезмерно сложный граф в `422 render_error`, а не в зависание.

## 8. Поиск и быстрый переход

```mermaid
flowchart LR
    Q["Ввод пользователя"] --> API["GET /api/search?q=..."]
    API --> Load["Store.List* для 4 типов"]
    Load --> Rank["internal/search:<br/>fuzzy.Score по полям"]
    Rank --> Sort["Сортировка по score,<br/>при равенстве — updatedAt desc"]
    Sort --> Limit["limit на тип (20 по умолчанию)"]
    Limit --> JSON["SearchResult<br/>steps/cases/suites/plans"]
```

- Для шагов учитываются `title`, `id`, `body` (действие), `expected` (ожидаемое поведение) и `description`; для остальных — `title`, `id`, `description`.
- Точное совпадение > префикс > подстрока > subsequence. При subsequence учитываются последовательные символы и границы слов.
- Ранжирование выполняется в Go после чтения коллекций. На текущих масштабах это проще и предсказуемее, чем настраиваемый full-text.
- **Важно:** поиск не является авторизационной границей (ролей нет в этой итерации).
- При вводе запроса UI использует debounce 120 мс и отменяет предыдущий запрос через `AbortController`.
- В режиме добавления элемент можно создать прямо из палитры: `POST` соответствующего типа, затем локальное добавление и автосохранение.

## 9. Переменные: пример приоритета

Пусть:

- план: `env=plan`, `shared=plan`, `planOnly=P`, `suiteOnly=PS`, `caseOnly=PC`;
- сьют: `shared=suite`, `suiteOnly=S`;
- кейс A: `env=caseA`, `shared=A`, `caseOnly=CA`;
- кейс B (вложен в A): `shared=B`.

Тогда:

| Контекст | `env` | `shared` | `suiteOnly` | `planOnly` | `caseOnly` |
|---|---|---|---|---|---|
| A внутри сьюта | `caseA` | `A` | `S` | `P` | `CA` |
| B внутри A внутри сьюта | `caseA` | `B` | `S` | `P` | `CA` |
| B напрямую в плане | `plan` | `B` | `PS` | `P` | `PC` |

Именно этот сценарий проверяется `scripts/smoke.mjs` (там добавлен ещё шаг; проверяются и действие, и ожидаемое поведение после подстановки).

## 10. API и ошибки

```mermaid
flowchart LR
    Req["HTTP request"] --> Log["logRequests"]
    Log --> Recover["recoverer"]
    Recover --> Sec["securityHeaders"]
    Sec --> Mux["ServeMux"]
    Mux --> Handler["handler"]
    Handler -->|"ошибка"| Fail["fail: error → HTTP"]
    Handler -->|"успех"| JSON["writeJSON"]
```

Порядок middleware снаружи внутрь: `logRequests → recoverer → securityHeaders → auth → mux`. `auth` пропускает `/api/health`, `/api/auth/*` и статику входа, защищает остальные `/api/*` и корень SPA; без сессии `/` перенаправляет на `/login`, а API отвечает `401 unauthorized`. CSP и security-заголовки:

- `Content-Security-Policy`;
- `X-Content-Type-Options: nosniff`;
- `Referrer-Policy: no-referrer`;
- `X-Frame-Options: DENY`;
- `Permissions-Policy` для камеры/микрофона/геолокации.

Ошибки домена:

| Домен | HTTP | Код |
|---|---|---|
| `validate.Error` | 400 | `validation_error` |
| `store.InvalidError` | 400 | `invalid_reference` |
| `store.ErrNotFound` | 404 | `not_found` |
| `store.InUseError` | 409 | `in_use` |
| `render` cycle/depth/steps | 422 | `render_error` |
| неизвестная ошибка | 500 | `internal_error` (детали только в лог) |

Транспортные таймауты: `ReadHeaderTimeout=10s`, `ReadTimeout=30s`, `WriteTimeout=60s`, `IdleTimeout=120s`. Тело обычного запроса ограничено 4 MiB, восстановление — 64 MiB.

Сессия — HMAC-подписанный `flexycases_session` с username и сроком действия; секрет сессии выводится из `AUTH_PASSWORD`, поэтому смена пароля инвалидирует старые cookie. Пароль в браузер и в backup не передаётся.

`GET /api/backup` экспортирует `Step`, `TestCase`, `TestSuite`, `TestPlan`, `ValueSet` и их связи в версионированный JSON. `POST /api/restore` валидирует формат, ссылки и циклы до удаления, затем одной write-транзакцией заменяет все узлы этих меток. Производные счётчики пересчитываются.

## 11. Фронтенд

```mermaid
flowchart TB
    main["main.js<br/>router, dashboard, списки, create"]
    caseE["editor-case.js"]
    stepE["editor-step.js"]
    suiteE["editor-suite.js"]
    planE["editor-plan.js"]
    preview["plan-preview.js"]
    content["plan-content.js<br/>общий рендер плана"]
    inline["inline-expansion.js<br/>inline-раскрытие кейсов и сьютов"]
    tfs["tfs-export.js<br/>CSV для TFS"]
    sets["editor-value-set.js<br/>наборы значений"]
    picker["value-set-picker.js<br/>поиск и быстрое создание набора"]
    theme["theme.js<br/>цветовые темы"]
    api["api.js"]
    ui["ui.js<br/>палитра, диалоги, тосты, saver"]
    comp["components.js<br/>vars, save state, drag-sort"]
    routes["routes.js"]
    session["session.js"]
    model["/api"]

    main --> caseE
    main --> stepE
    main --> suiteE
    main --> planE
    main --> preview
    main --> api
    main --> ui
    main --> comp
    main --> routes
    main --> session
    caseE --> api
    caseE --> ui
    caseE --> comp
    caseE --> routes
    caseE --> session
    caseE --> inline
    caseE --> tfs
    suiteE --> api
    suiteE --> ui
    suiteE --> comp
    suiteE --> inline
    suiteE --> tfs
    planE --> api
    main --> sets
    main --> picker
    main --> theme
    comp --> picker
    picker --> api
    picker --> ui
    planE --> ui
    planE --> comp
    planE --> content
    preview --> api
    preview --> ui
    preview --> content
    content --> ui
    inline --> ui
    inline --> content
    tfs --> api
    tfs --> ui
    ui --> api
    api --> model
```

- Роутинг hash-based (`#/cases/{id}`). Серверу не нужен SPA-fallback; статика отдаётся как есть.
- `session.js` хранит единственный активный автосейвер. Роутер перед сменой hash делает `flush()`, затем `dispose()`.
- `ui.js` содержит Obsidian-палитру, модальные окна, тосты и `createSaver`.
- `components.js` — общие части редакторов: переменные, статус сохранения, drag-sort, нормализация summary.
- Все пользовательские строки экранируются (`esc`); HTML вставляется только из проверенных шаблонов.
- Шрифты и иконки локальные; CSP запрещает inline-скрипты и inline-стили.
- Интерактив без сборщика: современные браузеры с ES-модулями, `fetch`, `URLSearchParams`, Unicode regex.
- `internal/render` проставляет top-level кейсам `entryIndex` — индекс записи плана. `plan-content.js` — общий рендер действий, ожидаемого поведения, вложенных кейсов и переменных для редактора и предпросмотра.
- Редактор плана (`editor-plan.js`) при нажатии «Раскрыть» запрашивает `/render`, группирует кейсы по `entryIndex` и показывает содержимое выбранного сьюта или кейса внутри той же карточки плана; кейсы сьюта и вложенные кейсы содержат ссылки на редактор.
- `inline-expansion.js` — общий контроллер inline-раскрытия для редакторов кейса (`/render` кейса) и сьюта (`/render` сьюта): режимы «полное содержимое» и «только шаги», один запрос, stale-маркер и «Обновить». `stepsListMarkup` в `plan-content.js` разворачивает дерево в плоский нумерованный список шагов. `editor-case.js` раскрывает вложенные кейсы, `editor-suite.js` — кейсы сьюта. Карточки и панели визуально те же, что и в плане.
- `value-set-picker.js` открывает окно выбора набора с поиском по названию, описанию и значениям, умеет создать набор без перехода в раздел и вернуть «обычное значение». То же окно создания используется кнопкой «Создать набор значений» в библиотеке.
- `theme.js` применяет одну из пяти палитр (`light`, `cool`, `dark`, `ocean`, `forest`) через `data-theme`, сохраняет выбор в `localStorage`; `theme-init.js` ставит тему до загрузки CSS.
- `editor-value-set.js` и раздел «Наборы значений» управляют именованными списками; `mountVariablesPanel` в компонентах показывает плашку выбранного набора и открывает `value-set-picker.js`.
- Списки библиотек имеют два представления: карточки и компактные строки. Выбор хранится в `localStorage` и общий для разделов.
- Счётчики обзора считаются независимыми подзапросами в одном Cypher-запросе, поэтому пустая коллекция не обнуляет остальные.
- `tfs-export.js` — клиентский экспорт в TFS: берёт `/render` кейса или сьюта, разворачивает вложенные кейсы в шаги и формирует CSV для Test Plans → Import test cases from CSV/XLSX. Параметры `Assigned To`, `Area Path`, `State` запрашиваются в диалоге и сохраняются в localStorage; серверная часть не нужна.

### Автосейв

```mermaid
stateDiagram-v2
    [*] --> Saved
    Saved --> Pending: input
    Pending --> Saving: debounce 650ms / flush
    Saving --> Saved: успех, ревизия не изменилась
    Saving --> Pending: успех, пользователь снова редактировал
    Saving --> Error: ошибка
    Error --> Saving: повторная попытка (Ctrl+S / клик / navigation)
    Pending --> Saving: navigation flush
    Saving --> Pending: изменения во время запроса
```

`flush()` дожидается текущего запроса, повторяет сохранение при изменениях ревизии, пробрасывает последнюю ошибку. Роутер при ошибке возвращает hash к последнему отрисованному состоянию.

## 12. Развёртывание

```mermaid
flowchart TB
    subgraph Host["Docker host"]
        subgraph Compose["Compose project: flexycases"]
            Web["app<br/>:8080 → host :8080 / APP_PORT"]
            DB["neo4j<br/>внутренняя сеть"]
            Vol[("./data/neo4j")]
        end
    end
    Browser["Браузер"] -->|"host APP_PORT"| Web
    Web -->|"bolt://neo4j:7687"| DB
    DB --- Vol
```

- `Dockerfile` — multi-stage: `golang:1.27-alpine` → `alpine:3.22` (по умолчанию через `IMAGE_REGISTRY`).
- Бинарник статический (`CGO_ENABLED=0`), запускается пользователем `app`.
- `HEALTHCHECK` приложения проверяет `/api/health`, который, в свою очередь, делает `RETURN 1` в Neo4j.
- `depends_on: condition: service_healthy` не даёт поднять app до готовности Neo4j. Дополнительно app ждёт БД до `DB_WAIT_TIMEOUT`.
- Neo4j не публикует порты. Приложение и база находятся в сети Compose `flexycases` и общаются по имени `neo4j`; снаружи опубликован только порт приложения.
- Neo4j dev-профиль: heap 256m, pagecache 64m. Для реальных объёмов увеличьте `NEO4J_HEAP`/`NEO4J_PAGECACHE`.
- Секреты передаются через `.env`; пример — `.env.example`. `AUTH_USERNAME`/`AUTH_PASSWORD` обязательны, `AUTH_SESSION_TTL_HOURS` задаёт срок сессии.
- Для внешнего доступа нужен TLS/reverse proxy: пароль и cookie идут по HTTP.
- `NEO4J_AUTH=neo4j/<password>` не должен попадать в публичный репозиторий.

## 13. Архитектурные решения

### Neo4j Community

- Естественно выражает переиспользование и вложенность связями.
- Открытый исходный код, зрелый драйвер для Go, официальный Docker-образ.
- Ограничения Community (кластеры, часть Enterprise-функций) для одного узла не критичны.
- Альтернативы (Kùzu, FalkorDB, Memgraph, Dgraph) рассматривались бы при других требованиях к лицензии/памяти; текущая схема переносима, так как API и рендер не зависят от Cypher.

### Позиция в relationship

- Даёт единый способ хранить порядок без отдельных узлов-обёрток.
- Легко перестраивается целиком при сохранении.
- Дубликаты шагов/кейсов поддерживаются без дополнительных ключей.
- Если понадобится хранить уникальные ID элементов и историю, можно ввести узлы `PlanItem`/`CaseItem`; API-контракт это переживёт.

### Статика в бинарнике

- Один образ, один healthcheck, нет CORS.
- Нет отдельного фронтенд-сервера и его уязвимостей.
- Минус — изменение JS/CSS требует пересборки образа (но не отдельного npm-пайплайна).

### Hash-роутинг

- Не требует настройки fallback на стороне Go.
- Глубокая ссылка на вложенный кейс/план работает после полной перезагрузки страницы.
- Минус — URL менее «чистый», чем History API; для внутреннего инструмента это приемлемо.

### Полная замена через PUT

- Простое и предсказуемое поведение для автосейва.
- Транзакционная целостность порядка.
- Ограничение: PATCH/частичные обновления не поддерживаются. При росте клиентов можно добавить оптимистические версии (`updatedAt`/`version`).

## 14. Масштабирование и развитие

- **Поиск:** перенести ранжирование в Neo4j full-text/vector или внешний поиск, оставив API-контракт.
- **История:** добавить `TestRun`, `StepResult`, снимок версии тест-плана. Сейчас план всегда раскрывает актуальные версии шагов и кейсов.
- **Права:** добавить пользователя/роль и проверять доступ к графовым проектам на уровне API (в этой итерации ролей нет).
- **Импорт/экспорт:** JSON/YAML, чтобы переносить библиотеки между стендами.
- **Версионирование:** immutable-версии шагов/кейсов и планов; сейчас изменения применяются ко всем ссылкам сразу.
- **Кэш:** ETag/Last-Modified для статики, кэш поисковых коллекций.
- **Оптимизация графа:** при десятках тысяч кейсов проверять глубину/циклы Cypher-запросом с ограничением, а не полным DFS; ввести индексы по `updatedAt`.

## 15. Ограничения и риски

1. Нет аутентификации/авторизации — по условию. Не выставлять в интернет без reverse proxy и аутентификации.
2. Нет истории запусков: «предпросмотр» не равен тест-менеджменту с результатами.
3. Neo4j Community требователен к памяти; dev-профиль рассчитан на небольшую библиотеку.
4. Редактирование не оптимистично по версиям: два одновременных редактора могут перетереть изменения друг друга.
5. Полная замена списка связей при каждом сохранении создаёт больше мусора для GC Neo4j при частых правках.
6. Поиск в памяти ограничен объёмом библиотеки; лимиты API защищают от перегрузки, но не заменяют индекс.
7. Ссылки на удалённые сущности защищены проверками, но при прямом вмешательстве в Neo4j могут появиться «висячие» данные, которые рендер частично переживает (пропускает отсутствующие).
