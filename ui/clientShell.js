// Общее меню устройства. Здесь можно переключать аккаунты, открывать панели и управлять комнатой с правами
// администратора.
// Подключаем связь с сервером и аккаунтами из ./clientNetwork.js.
import {
    // Меню объединяет аккаунты устройства и действия за открытым столом. Серверные команды должны уходить от
    // нужного участника.
    addDeviceAccount, getDeviceAccounts, logoutDeviceAccount,
    logoutAllDeviceAccounts, requestPrimaryLobby
} from "../clientNetwork.js";
import { sendtoServer } from "../clientNetwork.js";
import { createLobbyScreen } from "./clientLoginScreen.js";

// Номер стола и его администратора определяют, кому показывать управление комнатой.
let currentRoomID = null;
let currentRoomAdminID = null;
// Запоминаем, какую фазу ещё разрешено вернуть к началу. После перехода кнопка потеряет силу.
let currentUndoPhase = null;
// Храним правила и состав текущей партии отдельно от настроек следующего запуска.
let currentRoomSettings = null;
let currentRoomPlayers = [];
let currentRoomGameState = null;
let currentRoomNextGameConfig = null;
// Игроки выбирают из одной палитры, чтобы их земли и фигуры легко было узнать на карте.
const PLAYER_COLOR_PALETTE = [
    { name: "Красный", value: "#e53935" }, { name: "Синий", value: "#2450d8" },
    { name: "Зелёный", value: "#43a047" }, { name: "Жёлтый", value: "#fdd835" },
    { name: "Фиолетовый", value: "#8e24aa" }, { name: "Оранжевый", value: "#fb8c00" },
    { name: "Бирюзовый", value: "#00acc1" }, { name: "Розовый", value: "#d81b60" },
    { name: "Коричневый", value: "#795548" }, { name: "Салатовый", value: "#c4c51c" },
    { name: "Серый", value: "#757575" }, { name: "Белый", value: "#eeeeee" }
];

// При загрузке страницы создаёт меню устройства, панели игры и обработчики их кнопок. Значение не возвращает.
export function initDeviceMenu() {
    // При повторном входе в комнату верхняя панель уже может существовать. Второй набор кнопок не нужен.
    if (document.getElementById("deviceTopBar")) return;
    // Верхняя панель остаётся на экране при переходах между игрой, заданиями и управлением аккаунтами.
    const bar = document.createElement("header");
    bar.id = "deviceTopBar";
    // Создаём верхние кнопки и скрытые панели состояния игры, квестов и славы. В меню устройства размещаем действия
    // с аккаунтами и комнатой.
    bar.innerHTML = `
        <div class="deviceTopBarStatus" aria-live="polite"></div>
        <div class="deviceTopBarButtons">
        <div id="statusTopBar" class="questTopBar statusTopBar" hidden>
            <button type="button" id="statusTopBarButton" aria-expanded="false" aria-controls="statusPanel">Состояние</button>
            <section id="statusPanel" aria-label="Состояние игры">
                <div class="statusTabs" role="tablist">
                    <button type="button" class="statusTab is-active" data-status-tab="player" role="tab" aria-selected="true">Мой игрок</button>
                    <button type="button" class="statusTab" data-status-tab="police" role="tab" aria-selected="false">Полиция</button>
                </div>
                <div id="statusPlayerContent" class="statusTabContent" role="tabpanel"></div>
                <div id="statusPoliceContent" class="statusTabContent" role="tabpanel" hidden></div>
            </section>
        </div>
        <div id="questTopBar" class="questTopBar" hidden>
            <button type="button" id="questTopBarButton" aria-expanded="false" aria-controls="questPanel">Квесты</button>
            <section id="questPanel" aria-label="Квесты">
                <div id="questPanelCards"></div>
                <small id="questPanelStatus" aria-live="polite"></small>
            </section>
        </div>
        <div id="gloryTopBar" class="questTopBar gloryTopBar" hidden>
            <button type="button" id="gloryTopBarButton" aria-expanded="false" aria-controls="gloryPanel">Слава</button>
            <section id="gloryPanel" aria-label="Очки славы игроков">
                <h2>Очки славы</h2>
                <div id="gloryPanelPlayers"></div>
            </section>
        </div>
        <div class="deviceMenu">
            <button type="button" id="deviceMenuButton" aria-label="Открыть меню" title="Меню" aria-expanded="false">⋮</button>
            <div class="deviceMenuPanel" id="deviceMenuPanel">
                <button type="button" id="changeRoomMenuItem">Сменить комнату</button>
                <button type="button" id="deviceAccountsMenuToggle" aria-expanded="false">Аккаунты <span>›</span></button>
                <div class="deviceAccountsSubmenu" id="deviceAccountsSubmenu">
                    <button type="button" id="addDeviceAccountButton">Добавить игрока</button>
                    <button type="button" id="manageDeviceAccountsButton">Аккаунты устройства</button>
                    <button type="button" id="logoutDeviceAccountButton">Выйти</button>
                    <button type="button" id="logoutAllDeviceAccountsButton">Выйти со всех</button>
                </div>
                <button type="button" id="roomAdminMenuToggle" aria-expanded="false" hidden>Администрирование <span>›</span></button>
                <div class="deviceAccountsSubmenu" id="roomAdminSubmenu" hidden>
                    <button type="button" id="deviceSettingsButton">Настройки комнаты</button>
                    <button type="button" id="startNewGameMenuItem">Начать новую игру</button>
                    <button type="button" id="undoLastPhaseMenuItem" hidden>Отменить фазу</button>
                    <button type="button" id="invitePlayersMenuItem">Пригласить игроков</button>
                </div>
            </div>
        </div>`;
    document.getElementById("GameStatus-text")?.remove();
    document.body.prepend(bar);
    // Общий фон нужен, пока открыто хотя бы одно всплывающее меню.
    const popoverBackdrop = document.createElement("div");
    popoverBackdrop.id = "topBarPopoverBackdrop";
    popoverBackdrop.hidden = true;
    popoverBackdrop.setAttribute("aria-hidden", "true");
    document.body.append(popoverBackdrop);
    // Нажатие мимо панели должно вернуть управление игровому полю и убрать перекрывающий его фон.
    popoverBackdrop.addEventListener("click", () => {
        closeQuestPanel();
        closeGloryPanel();
        closeStatusPanel();
    });

    document.getElementById("deviceMenuButton").addEventListener("click", event => {
        event.stopPropagation();
        closeQuestPanel(); closeGloryPanel(); closeStatusPanel();
        // Кнопка меню управляет видимостью всего списка действий устройства.
        const panel = document.getElementById("deviceMenuPanel");
        const open = panel.classList.toggle("open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
    });
    document.getElementById("deviceAccountsMenuToggle").addEventListener("click", event => {
        event.stopPropagation();
        // Список аккаунтов раскрываем внутри меню, чтобы не перекрывать поле ещё одним окном.
        const submenu = document.getElementById("deviceAccountsSubmenu");
        const open = submenu.classList.toggle("open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
    });
    document.getElementById("questTopBarButton").addEventListener("click", event => {
        event.stopPropagation();
        closeGloryPanel(); closeStatusPanel(); closeDeviceMenu();
        // Панель личных карт открывается по запросу игрока, чтобы задания не были постоянно видны на общем экране.
        const panel = document.getElementById("questPanel");
        const open = panel.classList.toggle("is-open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
        syncPopoverBackdrop();
    });
    document.getElementById("gloryTopBarButton").addEventListener("click", event => {
        event.stopPropagation();
        closeQuestPanel(); closeStatusPanel(); closeDeviceMenu();
        // Для просмотра счёта не нужно прерывать текущую фазу.
        const panel = document.getElementById("gloryPanel");
        const open = panel.classList.toggle("is-open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
        syncPopoverBackdrop();
    });
    document.getElementById("statusTopBarButton").addEventListener("click", event => {
        event.stopPropagation();
        closeQuestPanel(); closeGloryPanel(); closeDeviceMenu();
        // На панели статуса можно сверить текущий ход, не меняя выбранную фигуру.
        const panel = document.getElementById("statusPanel");
        const open = panel.classList.toggle("is-open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
        syncPopoverBackdrop();
    });
    // Для каждой вкладки назначаем действие щелчка, чтобы показать нужную часть состояния игры. Оба обработчика
    // обновляют экран.
    document.querySelectorAll("[data-status-tab]").forEach(button => button.addEventListener("click", () => {
        // В selected читаем с нажатой кнопки, какую вкладку открыть, игрока или полиции.
        const selected = button.dataset.statusTab;
        // Для каждой вкладки отмечаем, выбрана ли она сейчас. Ничего не возвращаем.
        document.querySelectorAll("[data-status-tab]").forEach(tab => {
            // В active проверяем, та ли это вкладка, на которую только что нажали.
            const active = tab === button;
            tab.classList.toggle("is-active", active);
            tab.setAttribute("aria-selected", String(active));
        });
        document.getElementById("statusPlayerContent").hidden = selected !== "player";
        document.getElementById("statusPoliceContent").hidden = selected !== "police";
    }));
    document.getElementById("roomAdminMenuToggle").addEventListener("click", event => {
        event.stopPropagation();
        // Действия администратора сгруппированы отдельно от обычных действий участника.
        const submenu = document.getElementById("roomAdminSubmenu");
        const open = submenu.classList.toggle("open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
    });
    document.getElementById("changeRoomMenuItem").addEventListener("click", showLobby);
    document.getElementById("startNewGameMenuItem").addEventListener("click", startNewGame);
    document.getElementById("undoLastPhaseMenuItem").addEventListener("click", undoLastPhase);
    document.getElementById("invitePlayersMenuItem").addEventListener("click", showInviteDialog);
    document.getElementById("addDeviceAccountButton").addEventListener("click", showAddAccountDialog);
    document.getElementById("manageDeviceAccountsButton").addEventListener("click", showDeviceAccountsDialog);
    document.getElementById("logoutDeviceAccountButton").addEventListener("click", () => {
        // При выходе одного игрока берём выбранную учётную запись, оставляя остальные подключёнными.
        const activeID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
        if (activeID) logoutDeviceAccount(activeID);
        closeDeviceMenu();
    });
    document.getElementById("logoutAllDeviceAccountsButton").addEventListener("click", logoutAllDeviceAccounts);
    document.getElementById("deviceSettingsButton").addEventListener("click", showRoomSettings);
    // При щелчке на странице закрываем панели, за пределами которых он произошёл. Результат виден в интерфейсе.
    document.addEventListener("click", event => {
        // Щелчок внутри своей панели не должен тут же её закрывать. Остальные открытые панели можно свернуть.
        if (!event.target.closest(".deviceMenu")) closeDeviceMenu();
        if (!event.target.closest(".questTopBar")) closeQuestPanel();
        if (!event.target.closest(".gloryTopBar")) closeGloryPanel();
        if (!event.target.closest(".statusTopBar")) closeStatusPanel();
    });
    // После смены аккаунтов обновляем доступные пункты меню и права текущего устройства.
    window.addEventListener("device-accounts-updated", refreshDeviceMenu);
    // После выхода из аккаунтов открываем стартовый экран и прячем игровое поле. Ничего не возвращаем.
    window.addEventListener("device-accounts-logged-out", () => {
        document.getElementById("startScreen").style.display = "block";
        document.getElementById("gameScreen").style.display = "none";
    });
    window.addEventListener("device-active-account-changed", event => updateDeviceTopBar(event.detail?.playerID));
    window.addEventListener("device-account-error", event => showInlineMessage(event.detail || "Ошибка аккаунта."));
    // При отказе сервера снова разрешаем сохранение и показываем причину в форме или отдельном сообщении. Ничего не
    // возвращаем.
    window.addEventListener("room-action-error", event => {
        // При отказе сервера снова разрешаем сохранение, чтобы администратор мог исправить форму.
        const status = document.getElementById("deviceSettingsStatus");
        const saveButton = document.getElementById("deviceSettingsSave");
        if (saveButton) saveButton.disabled = false;
        if (status) status.textContent = event.detail?.text ?? "Не удалось сохранить настройки.";
        else showInlineMessage(event.detail?.text ?? "Не удалось выполнить действие.");
    });
    // При ответе о настройках сверяем номер комнаты и обновляем меню, состав и отложенные параметры. Ничего не
    // возвращаем.
    window.addEventListener("room-settings-updated", event => {
        // Обновление настроек относится только к открытому столу. Чужой ответ не должен заменять его правила.
        const room = event.detail?.room;
        if (room && Number(room.id) === Number(currentRoomID)) {
            if (event.detail?.nextGameConfig !== undefined) currentRoomNextGameConfig = event.detail.nextGameConfig;
            // Если изменился состав, перерисовываем ещё открытый список, чтобы в очереди появились новые участники.
            if (event.detail?.membersChanged) {
                if (document.getElementById("deviceDialog")?.classList.contains("roomSettingsDialog")) {
                    closeDeviceDialog();
                    showInlineMessage("Состав игроков изменился. Откройте настройки ещё раз.");
                }
            // После обычного сохранения показываем подтверждение и убираем завершённую форму.
            } else {
                closeDeviceDialog();
                showInlineMessage("Настройки комнаты сохранены.");
            }
        }
    });
    refreshDeviceMenu();
}

// При закрытии меню скрывает его и согласует видимость затемнения. Значение не возвращает.
function closeDeviceMenu() {
    // Закрываем и вложенные разделы, чтобы при следующем открытии меню не раскрылись прежние действия.
    document.getElementById("deviceMenuPanel")?.classList.remove("open");
    document.getElementById("deviceAccountsSubmenu")?.classList.remove("open");
    document.getElementById("roomAdminSubmenu")?.classList.remove("open");
    document.getElementById("deviceMenuButton")?.setAttribute("aria-expanded", "false");
    document.getElementById("deviceAccountsMenuToggle")?.setAttribute("aria-expanded", "false");
    document.getElementById("roomAdminMenuToggle")?.setAttribute("aria-expanded", "false");
}

// Когда карточки больше не нужны, закрывает панель квестов и обновляет фон. Значение не возвращает.
function closeQuestPanel() {
    // После закрытия личных карт проверяем, нужен ли ещё фон другой панели.
    document.getElementById("questPanel")?.classList.remove("is-open");
    document.getElementById("questTopBarButton")?.setAttribute("aria-expanded", "false");
    syncPopoverBackdrop();
}

// При закрытии рейтинга скрывает панель славы и обновляет фон. Значение не возвращает.
function closeGloryPanel() {
    // Видимость таблицы славы и состояние её кнопки должны совпадать.
    document.getElementById("gloryPanel")?.classList.remove("is-open");
    document.getElementById("gloryTopBarButton")?.setAttribute("aria-expanded", "false");
    syncPopoverBackdrop();
}

// При закрытии сведений скрывает панель состояния и обновляет фон. Значение не возвращает.
function closeStatusPanel() {
    // При закрытии сведений о ходе возвращаем доступ к участкам под панелью.
    document.getElementById("statusPanel")?.classList.remove("is-open");
    document.getElementById("statusTopBarButton")?.setAttribute("aria-expanded", "false");
    syncPopoverBackdrop();
}

// После открытия или закрытия панели решает, нужен ли общий затемнённый фон. Значение не возвращает.
function syncPopoverBackdrop() {
    // Пока открыта хотя бы одна панель, фон продолжает принимать нажатия мимо неё.
    const isOpen = document.getElementById("questPanel")?.classList.contains("is-open")
        || document.getElementById("gloryPanel")?.classList.contains("is-open")
        || document.getElementById("statusPanel")?.classList.contains("is-open");
    // backdrop — затемнение под окном или панелью.
    const backdrop = document.getElementById("topBarPopoverBackdrop");
    if (backdrop) backdrop.hidden = !isOpen;
}

// При смене аккаунтов обновляет доступные пункты меню устройства. Значение не возвращает.
function refreshDeviceMenu() {
    // При смене состава аккаунтов верхняя полоса должна соответствовать текущему устройству.
    const accounts = getDeviceAccounts();
    // bar — панель со сведениями об игроке.
    const bar = document.getElementById("deviceTopBar");
    if (!bar) return;
    bar.classList.toggle("visible", accounts.length > 0);
    updateDeviceTopBar(JSON.parse(localStorage.getItem("activePlayer") || "null"));
}

// При смене игрока обновляет верхнюю панель с данными текущего аккаунта. Значение не возвращает.
export function updateDeviceTopBar(currentPlayerID = null) {
    // Общая панель может быть ещё не создана при получении первого ответа сервера.
    const bar = document.getElementById("deviceTopBar");
    if (!bar) return;
    bar.dataset.playerId = currentPlayerID == null ? "" : String(currentPlayerID);
    bar.classList.toggle("visible", getDeviceAccounts().length > 0);
    // Права зависят от присутствия администратора среди подключённых здесь аккаунтов.
    const isRoomAdmin = currentRoomID !== null && currentRoomAdminID !== null
        && getDeviceAccounts().some(account => Number(account.playerID) === Number(currentRoomAdminID));
    const adminToggle = document.getElementById("roomAdminMenuToggle");
    const adminSubmenu = document.getElementById("roomAdminSubmenu");
    // При утрате прав убираем и кнопку, и открытый ранее список команд.
    if (adminToggle) adminToggle.hidden = !isRoomAdmin;
    if (adminSubmenu) {
        adminSubmenu.hidden = !isRoomAdmin;
        if (!isRoomAdmin) adminSubmenu.classList.remove("open");
    }
    updateRoomPhaseUndo(currentUndoPhase);
}

// При смене комнаты или её данных запоминает настройки, состав и администратора и обновляет доступные действия.
// Значение не возвращает.
export function updateRoomAdminState(roomID, adminPlayerID, gameSettings = null, players = null, gameState = null, nextGameConfig = undefined, roomMembers = null) {
    // Меню использует последние известные сведения. Частичное обновление комнаты не должно потерять остальных
    // участников.
    currentRoomID = roomID == null ? null : Number(roomID);
    currentRoomAdminID = adminPlayerID == null ? null : Number(adminPlayerID);
    if (gameSettings) currentRoomSettings = gameSettings;
    if (Array.isArray(roomMembers)) currentRoomPlayers = roomMembers;
    else if (Array.isArray(players) && currentRoomID !== null && currentRoomGameState?.activePhase === "lobby") currentRoomPlayers = players;
    // Не смешиваем положение на текущем поле с правилами, отложенными для следующей игры.
    if (gameState) currentRoomGameState = gameState;
    if (nextGameConfig !== undefined) currentRoomNextGameConfig = nextGameConfig;
    // После выхода не оставляем в меню доступ к настройкам прежней комнаты.
    if (currentRoomID === null) {
        currentRoomSettings = null;
        currentRoomPlayers = [];
        currentRoomGameState = null;
        currentRoomNextGameConfig = null;
        closeDeviceDialog();
    }
    // Квесты, слава и текущая фаза имеют смысл только внутри стола.
    const questTopBar = document.getElementById("questTopBar");
    // gloryTopBar — кнопка панели в верхней части экрана.
    const gloryTopBar = document.getElementById("gloryTopBar");
    const statusTopBar = document.getElementById("statusTopBar");
    if (questTopBar) questTopBar.hidden = currentRoomID === null;
    if (gloryTopBar) gloryTopBar.hidden = currentRoomID === null;
    if (statusTopBar) statusTopBar.hidden = currentRoomID === null;
    // Скрытой кнопки мало, нужно закрыть и уже раскрытые панели прошлой партии.
    if (currentRoomID === null) { closeQuestPanel(); closeGloryPanel(); closeStatusPanel(); }
    updateDeviceTopBar(JSON.parse(localStorage.getItem("activePlayer") || "null"));
}

// Перед показом административных действий возвращает true, если на устройстве есть аккаунт администратора
// текущей комнаты.
export function isCurrentRoomAdmin() {
    // Административное действие доступно, когда на устройстве есть аккаунт владельца текущего стола.
    return currentRoomID !== null && currentRoomAdminID !== null
        && getDeviceAccounts().some(account => Number(account.playerID) === Number(currentRoomAdminID));
}

// После изменения хода запоминает доступную отмену и обновляет её кнопку. Значение не возвращает.
export function updateRoomPhaseUndo(undoPhase = null) {
    // Название фазы подскажет, какое действие администратор вернёт к началу.
    currentUndoPhase = ["move", "hire"].includes(undoPhase?.phase) ? undoPhase : null;
    const button = document.getElementById("undoLastPhaseMenuItem");
    if (!button) return;
    // Кнопка отмены нужна только администратору и только при доступной точке возврата.
    const isRoomAdmin = currentRoomID !== null && currentRoomAdminID !== null
        && getDeviceAccounts().some(account => Number(account.playerID) === Number(currentRoomAdminID));
    const labels = { move: "движение", hire: "наём" };
    button.textContent = currentUndoPhase ? `Отменить фазу: ${labels[currentUndoPhase.phase]}` : "Отменить фазу";
    button.hidden = !isRoomAdmin || !currentUndoPhase;
}

// При подтверждении администратором запрашивает возврат к началу текущей фазы. Значение не возвращает.
function undoLastPhase() {
    // Запрос должен идти от администратора, даже если на том же устройстве сейчас ходит другой участник.
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === Number(currentRoomAdminID));
    const playerID = Number(adminAccount?.playerID);
    if (!currentRoomID || !playerID || !currentUndoPhase) return;
    // Перед отменой называем фазу, поскольку вместе с ней исчезнут уже сделанные в ней покупки или движения.
    const labels = { move: "движения", hire: "найма" };
    if (!window.confirm(`Отменить текущую фазу ${labels[currentUndoPhase.phase]} и вернуть состояние к её началу?`)) return;
    closeDeviceMenu();
    sendtoServer("undoLastPhase", { roomID: currentRoomID, playerID }, playerID);
}

// По подтверждению администратора просит сервер сбросить партию и начать расстановку. Значение не возвращает.
function startNewGame() {
    // Связываем запуск с текущей комнатой и реальным подключением её администратора.
    const roomID = currentRoomID;
    // adminAccount — аккаунт администратора на устройстве.
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === Number(currentRoomAdminID));
    const playerID = Number(adminAccount?.playerID);
    if (!roomID || !playerID) return;
    closeDeviceMenu();
    // Новая партия заменит нынешнюю позицию. Даём возможность отменить случайное нажатие.
    if (!window.confirm("Начать новую игру? Текущее состояние комнаты будет сброшено, затем игроки расставят бандитов, генералов и боссов.")) return;
    sendtoServer("startNewGame", { roomID, playerID }, playerID);
}

// По нажатию приглашения открывает ввод логина и готовит отправку в текущую комнату. Значение не возвращает.
function showInviteDialog() {
    closeDeviceMenu();
    // Сверяем открытый стол перед приглашением, чтобы новый игрок попал в нужную комнату.
    const room = JSON.parse(localStorage.getItem("activeRoom") || "null");
    if (!room || Number(room.id) !== Number(currentRoomID)) return;
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    // Отделяем ввод логина от карты. Щелчки при вводе не должны выбирать территорию.
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    // В окно приглашения подставляем номер комнаты и карту. Оставляем поля для логина, результата отправки и кнопок.
    dialog.innerHTML = `<h2>Пригласить игрока</h2><p>Комната №${Number(room.id)} · ${room.map || "—"}</p>
        <label>Логин игрока<input id="invitePlayerLogin" autocomplete="off"></label>
        <p id="roomInviteStatus" role="status"></p>
        <div class="deviceDialogActions"><button type="button" id="inviteDialogClose">Закрыть</button><button type="button" id="sendRoomInvite">Отправить</button></div>`;
    // При завершении ввода приглашения убирает окно и затемнение. Значение не возвращает.
    const close = () => { overlay.remove(); dialog.remove(); };
    // Закрытие по фону не должно срабатывать при нажатии внутри формы.
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#inviteDialogClose").addEventListener("click", close);
    // При нажатии отправки проверяем логин и просим сервер пригласить игрока. Результат отображаем в форме.
    dialog.querySelector("#sendRoomInvite").addEventListener("click", () => {
        // Приглашение направляется по логину. Пустое поле оставляем открытым для исправления.
        const login = dialog.querySelector("#invitePlayerLogin").value.trim();
        if (!login) { dialog.querySelector("#roomInviteStatus").textContent = "Введите логин игрока."; return; }
        if (!sendtoServer("invitePlayer", { roomID: room.id, login })) dialog.querySelector("#roomInviteStatus").textContent = "Нет соединения с сервером.";
    });
    document.body.append(overlay, dialog);
}

// На устройство может прийти приглашение для дополнительного аккаунта. Сохраняем, кого именно позвали.
window.addEventListener("room-invitation", event => {
    const invite = event.detail;
    if (!invite) return;
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    // В отдельном окне показываем, в какую комнату приглашают, и оставляем решение за получателем.
    const overlay = document.createElement("div"); overlay.id = "deviceDialogOverlay"; overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section"); dialog.id = "deviceDialog"; dialog.className = "deviceDialog";
    dialog.innerHTML = "<h2>Приглашение в игру</h2><p></p><div class=\"deviceDialogActions\"><button id=\"declineRoomInvite\">Отклонить</button><button id=\"acceptRoomInvite\">Принять</button></div>";
    dialog.querySelector("p").textContent = invite.inviterName + " приглашает в «" + invite.roomName + "» · " + invite.map;
    // После ответа на входящее приглашение закрывает его окно и затемнение. Значение не возвращает.
    const close = () => { overlay.remove(); dialog.remove(); };
    // Если закрыть окно, ответ не должен уйти от имени случайно выбранного аккаунта.
    overlay.addEventListener("click", close); dialog.addEventListener("click", e => e.stopPropagation());
    // Связываем каждую кнопку selector с ответом accept. Кнопка принятия передаст true, отклонения — false.
    for (const [selector, accept] of [["#acceptRoomInvite", true], ["#declineRoomInvite", false]]) {
        dialog.querySelector(selector).addEventListener("click", () => {
            // Передаём и решение, и номер приглашения. Старое окно не даёт попасть в другой стол.
            const sent = sendtoServer("respondRoomInvite", {
                roomID: invite.roomID, inviteId: invite.inviteId, accept
            // Используем соединение того игрока, которому пришло приглашение.
            }, Number(invite.playerID));
            // При потере связи согласие ещё не принято, поэтому показываем причину.
            if (!sent) showInlineMessage("Нет соединения с аккаунтом, которому адресовано приглашение.");
            close();
        });
    }
    document.body.append(overlay, dialog);
});

// Отправителю нужно подтверждение доставки запроса, даже если приглашённый ещё не принял решение.
window.addEventListener("room-invite-sent", event => showInlineMessage(event.detail?.text || "Приглашение отправлено."));

// По выбору лобби закрывает меню, сбрасывает данные открытой комнаты и запрашивает список комнат. Значение не
// возвращает.
function showLobby() {
    // Возвращаем список столов и закрываем элементы, которые нужны только в текущей партии.
    closeDeviceMenu();
    updateRoomAdminState(null, null);
    document.getElementById("startScreen").style.display = "block";
    document.getElementById("gameScreen").style.display = "none";
    document.getElementById("GameStatus-text").textContent = "Лобби";
    createLobbyScreen([]);
    requestPrimaryLobby();
}

// При добавлении аккаунта открывает форму логина и пароля для отдельного подключения. Значение не возвращает.
function showAddAccountDialog() {
    closeDeviceMenu();
    document.getElementById("deviceDialog")?.remove();
    // Для добавления второго игрока не требуется выходить из основного профиля.
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    // Помещаем в окно поля логина и пароля дополнительного аккаунта, сообщение о состоянии и кнопки управления
    // входом.
    dialog.innerHTML = `
        <h2>Добавить игрока</h2>
        <label>Логин<input id="deviceAccountLogin" autocomplete="username"></label>
        <label>Пароль<input id="deviceAccountPassword" type="password" autocomplete="current-password"></label>
        <div class="deviceDialogActions"><button type="button" id="deviceAccountCancel">Отмена</button><button type="button" id="deviceAccountSubmit">Войти</button></div>`;
    // При закрытии формы добавления аккаунта удаляет окно вместе с фоном. Значение не возвращает.
    const close = () => { overlay.remove(); dialog.remove(); };
    // Нажатие на поле ввода должно остаться внутри формы. Вне окна можно отменить добавление.
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceAccountCancel").addEventListener("click", close);
    dialog.querySelector("#deviceAccountSubmit").addEventListener("click", () => {
        // Логин и пароль нужны для подтверждения нового аккаунта. Без одного из них подключение не начинаем.
        const login = dialog.querySelector("#deviceAccountLogin").value.trim();
        const password = dialog.querySelector("#deviceAccountPassword").value;
        if (!login || !password) return showInlineMessage("Введите логин и пароль.");
        dialog.querySelector("#deviceAccountSubmit").disabled = true;
        addDeviceAccount(login, password);
        close();
    });
    document.body.append(overlay, dialog);
}

// По запросу списка аккаунтов показывает сохранённые входы и доступные действия. Значение не возвращает.
function showDeviceAccountsDialog() {
    closeDeviceMenu();
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    // Перечитываем список при каждом открытии. С прошлого просмотра игрок мог подключиться с другого устройства.
    const accounts = getDeviceAccounts();
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    dialog.innerHTML = "<h2>Аккаунты устройства</h2><div id=\"deviceAccountList\"></div><div class=\"deviceDialogActions\"><button type=\"button\" id=\"deviceAccountClose\">Закрыть</button></div>";
    // В list находим область окна, в которой перечислены сохранённые на устройстве аккаунты.
    const list = dialog.querySelector("#deviceAccountList");
    // У каждого аккаунта своя строка и своя кнопка выхода, чтобы не отключить остальных участников.
    for (const account of accounts) {
        const row = document.createElement("div");
        row.className = "deviceAccountRow";
        const name = document.createElement("span");
        name.textContent = `${account.label || `Игрок ${account.playerID}`}${account.primary ? " · основной" : ""}`;
        // В remove создаём кнопку выхода из конкретного аккаунта на этом устройстве.
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Удалить";
        // После выхода обновляем оставшийся список. Если он пуст, дальнейшее управление аккаунтами здесь не
        // требуется.
        remove.addEventListener("click", () => {
            logoutDeviceAccount(account.playerID);
            row.remove();
            if (!getDeviceAccounts().length) { overlay.remove(); dialog.remove(); }
        });
        row.append(name, remove);
        list.append(row);
    }
    // При выходе из списка аккаунтов убирает окно и его фон. Значение не возвращает.
    const close = () => { overlay.remove(); dialog.remove(); };
    // Щелчок на строке не должен закрыть список раньше, чем обработается выход.
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceAccountClose").addEventListener("click", close);
    document.body.append(overlay, dialog);
}

// При переходе к другому окну закрывает текущий диалог устройства. Значение не возвращает.
function closeDeviceDialog() {
    // Вместе с диалогом убираем перекрывающий поле фон, иначе карта перестанет принимать нажатия.
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
}

// Названия фаз для людей отделены от обозначений, по которым сервер строит очередь.
const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём" };

// По выбору настроек строит редактор состава, очереди, цен и правил и собирает данные для сохранения. Значение
// не возвращает.
function showRoomSettings() {
    closeDeviceMenu();
    closeDeviceDialog();
    // Повторно проверяем права и комнату при открытии формы. Состояние могло измениться после раскрытия меню.
    if (!isCurrentRoomAdmin()) return;
    const room = JSON.parse(localStorage.getItem("activeRoom") || "null");
    if (!room || Number(room.id) !== Number(currentRoomID) || !currentRoomSettings) {
        showInlineMessage("Сначала загрузите состояние комнаты.");
        return;
    }
    // Пока редактируем стол, действия в форме не должны попасть на карту под ней.
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog roomSettingsDialog";
    // Сначала показываем уже отложенные изменения, чтобы следующая правка не затёрла предыдущую.
    const stagedConfig = currentRoomNextGameConfig;
    // roomSettings — правила и числовые настройки партии.
    const roomSettings = stagedConfig ?? room;
    const settings = stagedConfig?.gameSettings ?? currentRoomSettings;
    // До старта параметры применяются к комнате сразу. Во время игры они готовят следующую партию.
    const isLobby = currentRoomGameState?.activePhase === "lobby";
    // Показываем прежние цены и условия, чтобы администратор мог поменять лишь часть правил.
    const prices = settings.prices ?? {};
    // Собираем настройки комнаты. Внутри шаблона Array.from вызывает функцию для семи позиций. Она прибавляет к
    // индексу два и возвращает вариант от 2 до 8 мест. Текущую вместимость помечаем выбранной.
    dialog.innerHTML = `
        <h2>Настройки комнаты</h2>
        <p class="roomSettingsIntro">${isLobby ? "Изменения применятся сразу." : "Изменения вступят в силу при следующем запуске игры."}</p>
        <fieldset><legend>Комната</legend>
            <label>Название<input id="settingsRoomName" maxlength="40" required value="${escapeAttr(roomSettings.name ?? room.name ?? "")}"></label>
            <label>Карта<select id="settingsMapInput" required><option value="">Загружаем карты…</option></select></label>
            <label>Максимум играющих<select id="settingsMaxPlayers">${Array.from({ length: 7 }, (_, index) => {
                // В count получаем число мест, прибавив к индексу два. Возвращаем строку выбора и выделяем вариант, совпадающий
                // с вместимостью комнаты.
                const count = index + 2; return `<option value="${count}" ${count === Number(roomSettings.maxPlayers ?? room.maxPlayers) ? "selected" : ""}>${count}</option>`;
            }).join("")}</select></label>
            <label>Новый пароль комнаты<input id="settingsNewPassword" type="password" maxlength="128" autocomplete="new-password" placeholder="Пусто — оставить текущий"></label>
            <label class="roomSettingsCheck"><input id="settingsRemovePassword" type="checkbox"> Снять пароль</label>
        </fieldset>
        <fieldset><legend>Порядок игры</legend>
            <label>Очередь ходов<select id="settingsPlayerOrderMode"><option value="manual">Вручную</option><option value="random">Случайно при запуске</option></select></label>
            <p class="settingsHint">Максимум задаёт число играющих. В комнату могут войти все желающие. Отметьте участников следующей игры; нажмите на имя, чтобы сразу изменить цвет жетона на карте.</p>
            <ol id="settingsPlayerOrder" class="settingsOrderList"></ol>
            <label>Стартовые территории<select id="settingsStartingTerritoryMode"><option value="random">Раздать случайно</option><option value="playerChoice">Выбирают игроки</option></select></label>
            <p class="settingsHint">После стартовой территории игроки по очереди расставят бандитов, генералов и боссов.</p>
            <label>Фазы хода <span class="settingsHint">Используйте стрелки, чтобы изменить порядок. Последняя фаза завершает ход.</span></label>
            <ol id="settingsPhaseOrder" class="settingsOrderList"></ol>
            <label>Стартовые деньги<input id="settingsStartingMoney" type="number" min="0" max="100000000" step="1" required value="${escapeAttr(settings.startingMoney ?? 1000)}"></label>
            <label>Стартовые бандиты на игрока<input id="settingsInitialBandits" type="number" min="1" max="500" step="1" required value="${escapeAttr(settings.initialBandits ?? 20)}"></label>
        </fieldset>
        <fieldset><legend>Полиция</legend>
            <div class="settingsPoliceDepartmentRules" role="radiogroup" aria-label="Правило полиции при уничтожении департамента">
                <label><input type="radio" name="settingsPoliceDepartmentCaptureRule" value="none"><span><strong>Без реакции полиции</strong><small>Уничтожение департамента не вызывает дополнительных эффектов. Участки появляются по обычным правилам.</small></span></label>
                <label><input type="radio" name="settingsPoliceDepartmentCaptureRule" value="random_territory"><span><strong>Участок на случайной территории</strong><small>После уничтожения департамента участок появляется на случайной другой территории карты, даже если она занята. Находящиеся там бандиты отправляются в тюрьму по обычным правилам.</small></span></label>
                <label><input type="radio" name="settingsPoliceDepartmentCaptureRule" value="same_district_other_territory"><span><strong>Участок в том же районе</strong><small>После уничтожения департамента участок появляется на случайной другой территории того же района, даже если она занята. Находящиеся там бандиты отправляются в тюрьму по обычным правилам.</small></span></label>
                <label><input type="radio" name="settingsPoliceDepartmentCaptureRule" value="replace_on_territory"><span><strong>Участок на месте департамента</strong><small>Департамент заменяется участком, а все оставшиеся на территории бандиты отправляются в тюрьму.</small></span></label>
            </div>
            ${numberSettingMarkup("Количество департаментов", "settingsPoliceDepartments", settings.policeDepartments, settings.policeDepartmentsMode, 0, 200)}
            <label>Бандиты в участке (в департаменте ×2)<input id="settingsPoliceBandits" type="number" min="1" max="500" step="1" required value="${escapeAttr(settings.policeBandits ?? 15)}"></label>
            ${numberSettingMarkup("Порог полицейского рейда", "settingsPoliceRaid", settings.policeRaid, settings.policeRaidMode, 1, 1000)}
            ${numberSettingMarkup("Порог поражения от полиции", "settingsPoliceDefeatLimit", settings.policeDefeatLimit, settings.policeDefeatLimitMode, 1, 1000)}
        </fieldset>
        <fieldset><legend>Экономика и победа</legend>
            <label>Изменение денег за бандита (− расход)<input id="settingsBanditsPrice" type="number" min="-1000000" max="1000000" step="1" required value="${escapeAttr(prices.banditsPrice ?? -20)}"></label>
            <label>Изменение денег за генерала (− расход)<input id="settingsGeneralsPrice" type="number" min="-1000000" max="1000000" step="1" required value="${escapeAttr(prices.generalsPrice ?? -40)}"></label>
            <label>Изменение денег за монополию (+ доход)<input id="settingsMonopolyPrice" type="number" min="-1000000" max="1000000" step="1" required value="${escapeAttr(prices.monopolyPrice ?? 100)}"></label>
            <label>Изменение денег за территорию (+ доход)<input id="settingsTerritoriesPrice" type="number" min="-1000000" max="1000000" step="1" required value="${escapeAttr(prices.territoriesPrice ?? 50)}"></label>
            <label>Слава для победы<input id="settingsGloryToWin" type="number" min="1" max="1000" step="1" required value="${escapeAttr(settings.gloryToWin ?? 10)}"></label>
            <label>Слава за уничтожение полицейского участка<input id="settingsPoliceStationGlory" type="number" min="0" max="1000" step="1" required value="${escapeAttr(settings.policeStationGlory ?? 2)}"></label>
            <label>Слава за уничтожение полицейского департамента<input id="settingsPoliceDepartmentGlory" type="number" min="0" max="1000" step="1" required value="${escapeAttr(settings.policeDepartmentGlory ?? 3)}"></label>
        </fieldset>
        <fieldset><legend>Квесты</legend>
            <label>Карт на руку в начале игры<input id="settingsQuestHandSize" type="number" min="1" max="10" step="1" required value="${escapeAttr(settings.questHandSize ?? 3)}"></label>
            <p class="settingsHint">Квесты включены всегда. За один ход можно предъявить несколько выполненных квестов.</p>
        </fieldset>
        <fieldset><legend>Фиксированные правила</legend><p class="settingsHint">Правила боя и здоровье босса определяются правилами игры и здесь не меняются.</p></fieldset>
        <p id="deviceSettingsStatus" role="status" aria-live="polite"></p>
        <div class="deviceDialogActions">${!isLobby && isCurrentRoomAdmin() ? '<button type="button" id="adminEditGameFromSettings">Правка игры</button>' : ''}<button type="button" id="deviceSettingsClose">Закрыть</button><button type="button" id="deviceSettingsSave">Сохранить</button></div>`;
    // В close сохраняем ссылку на функцию закрытия окна. Сейчас она ещё не вызывается.
    const close = closeDeviceDialog;
    // Закрытие по фону позволяет выйти из редактирования без отправки формы.
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceSettingsClose").addEventListener("click", close);
    dialog.querySelector("#adminEditGameFromSettings")?.addEventListener("click", () => {
        closeDeviceDialog();
        document.dispatchEvent(new Event("open-admin-game-editor"));
    });
    // Для перестановки фаз и игроков используем отдельные списки. Сама партия до сохранения продолжает идти по
    // старым правилам.
    const phaseOrder = [...(settings.phaseOrder ?? ["balance", "move", "attack", "police", "hire"])];
    // В departmentCaptureRule берём правило появления участка после захвата департамента. Неизвестный вариант
    // заменяем стандартным.
    const departmentCaptureRule = ["random_territory", "same_district_other_territory", "replace_on_territory"].includes(settings.policeDepartmentCaptureRule)
        ? settings.policeDepartmentCaptureRule : "none";
    dialog.querySelector(`input[name="settingsPoliceDepartmentCaptureRule"][value="${departmentCaptureRule}"]`).checked = true;
    const playerOrder = [...(settings.roomPlayerOrder ?? settings.playerOrder ?? currentRoomPlayers.map(player => player.id))].map(Number);
    // Участие и цвет связаны с номером игрока. При перестановке его строки они должны переехать вместе с ним.
    const playingPlayerIDs = new Set((settings.playingPlayerIDs ?? currentRoomPlayers.map(player => player.id)).map(Number));
    const playerColors = new Map(currentRoomPlayers.map(player => [Number(player.id), player.color ?? "#777777"]));
    // При изменении очереди заново рисует её строки с названиями и кнопками перемещения. Значение не возвращает.
    const renderOrder = (list, values, names, key, movable = true) => {
        list.replaceChildren();
        // Для каждого участника или этапа строим строку с подписью и управлением положением в очереди. Результат
        // остаётся в списке.
        values.forEach((value, index) => {
            // Для игрока кроме номера очереди нужны имя, цвет и возможность перейти в наблюдатели.
            const row = document.createElement("li");
            if (key === "player") {
                const player = currentRoomPlayers.find(entry => Number(entry.id) === Number(value));
                const label = document.createElement("button");
                label.type = "button";
                label.className = "settingsPlayerColorButton";
                label.textContent = names(value);
                label.style.color = playerColors.get(Number(value));
                label.style.textShadow = "0 1px 3px rgba(0,0,0,.95), 0 0 2px #000";
                label.title = "Нажмите, чтобы изменить цвет игрока";
                // По нажатию на имя можно выбрать цвет, которым будут обозначены владения.
                label.addEventListener("click", () => {
                    dialog.querySelector(".playerColorPicker")?.remove();
                    const picker = document.createElement("div");
                    picker.className = "playerColorPicker";
                    picker.setAttribute("role", "group");
                    picker.setAttribute("aria-label", `Цвет игрока ${names(value)}`);
                    // Образец показывает реальный цвет карты, чтобы участники могли выбрать различимые оттенки.
                    for (const color of PLAYER_COLOR_PALETTE) {
                        const swatch = document.createElement("button");
                        swatch.type = "button";
                        swatch.className = "playerColorSwatch";
                        swatch.style.setProperty("--player-swatch", color.value);
                        swatch.setAttribute("aria-label", color.name);
                        swatch.title = color.name;
                        // Если у игрока выбран этот цвет, отмечаем образец как нажатый для вспомогательных средств чтения.
                        swatch.setAttribute("aria-pressed", String(playerColors.get(Number(value)).toLowerCase() === color.value));
                        // Подсвечиваем выбранный образец и снимаем старую отметку. У одного игрока только один цвет.
                        swatch.addEventListener("click", () => {
                            playerColors.set(Number(value), color.value);
                            label.style.color = color.value;
                            for (const button of picker.querySelectorAll(".playerColorSwatch")) {
                                button.setAttribute("aria-pressed", String(button === swatch));
                            }
                        });
                        picker.append(swatch);
                    }
                    label.closest("li").after(picker);
                });
                // В active создаём флажок участия игрока в следующей партии.
                const active = document.createElement("input");
                active.type = "checkbox";
                active.checked = playingPlayerIDs.has(Number(value));
                active.setAttribute("aria-label", `${names(value)} участвует в игре`);
                // Отключение флажка убирает игрока из следующей партии, сохраняя его членство в комнате.
                active.addEventListener("change", () => {
                    if (active.checked) playingPlayerIDs.add(Number(value));
                    else playingPlayerIDs.delete(Number(value));
                    label.style.opacity = active.checked ? "1" : ".45";
                    updateActivePlayerCount();
                });
                label.style.opacity = active.checked ? "1" : ".45";
                row.append(active, label);
            // В строке фазы нужен её понятный заголовок без игровых настроек участника.
            } else {
                const label = document.createElement("span");
                label.textContent = names(value);
                row.append(label);
            }
            // Стрелки нужны только при ручном порядке. При жеребьёвке порядок определит сервер.
            if (movable) {
                for (const [direction, glyph, title] of [[-1, "↑", "Выше"], [1, "↓", "Ниже"]]) {
                    const button = document.createElement("button");
                    button.type = "button"; button.textContent = glyph; button.title = title;
                    button.disabled = index + direction < 0 || index + direction >= values.length;
                    // Переставляем соседние строки и заново показываем их порядок до сохранения.
                    button.addEventListener("click", () => {
                        [values[index], values[index + direction]] = [values[index + direction], values[index]];
                        renderOrder(list, values, names, key, key === "player" ? dialog.querySelector("#settingsPlayerOrderMode").value === "manual" : true);
                    });
                    row.append(button);
                }
            }
            list.appendChild(row);
        });
    };
    // Для подписи участника возвращает имя по номеру или запасное название.
    const playerName = id => currentRoomPlayers.find(player => Number(player.id) === Number(id))?.name ?? `Игрок ${id}`;
    // Общее число участников и число тех, кто будет играть, могут отличаться.
    const activeCountStatus = document.createElement("p");
    activeCountStatus.className = "settingsHint";
    activeCountStatus.id = "settingsActivePlayerCount";
    dialog.querySelector("#settingsPlayerOrder").before(activeCountStatus);
    // При включении и отключении участников пересчитывает выбранных игроков и меняет подсказку. Значение не
    // возвращает.
    const updateActivePlayerCount = () => {
        // Предупреждаем цветом, когда участников меньше двух или больше указанного числа мест.
        const maximum = Number(dialog.querySelector("#settingsMaxPlayers").value);
        activeCountStatus.textContent = `В следующей игре участвуют: ${playingPlayerIDs.size} из ${currentRoomPlayers.length} (максимум ${maximum})`;
        activeCountStatus.style.color = playingPlayerIDs.size >= 2 && playingPlayerIDs.size <= maximum ? "" : "#ff8b82";
    };
    // При изменении вместимости нужно снова проверить допустимость выбранного состава.
    renderOrder(dialog.querySelector("#settingsPlayerOrder"), playerOrder, playerName, "player", settings.playerOrderMode !== "random");
    updateActivePlayerCount();
    dialog.querySelector("#settingsMaxPlayers").addEventListener("change", updateActivePlayerCount);
    renderOrder(dialog.querySelector("#settingsPhaseOrder"), phaseOrder, phase => phaseLabels[phase] ?? phase, "phase");
    dialog.querySelector("#settingsPlayerOrderMode").value = settings.playerOrderMode === "random" ? "random" : "manual";
    dialog.querySelector("#settingsPlayerOrderMode").addEventListener("change", event => renderOrder(
        dialog.querySelector("#settingsPlayerOrder"), playerOrder, playerName, "player", event.target.value === "manual"));
    dialog.querySelector("#settingsStartingTerritoryMode").value = settings.startingTerritoryMode === "playerChoice" ? "playerChoice" : "random";
    // Из каждой строки берём обозначение поля, переключателя, ключ настройки и текущий режим. Эта четвёрка связывает
    // ввод числа с автоматическим расчётом.
    for (const [inputID, modeID, setting, mode] of [
        ["settingsPoliceDepartments", "settingsPoliceDepartmentsMode", "policeDepartments", "policeDepartmentsMode"],
        ["settingsPoliceRaid", "settingsPoliceRaidMode", "policeRaid", "policeRaidMode"],
        ["settingsPoliceDefeatLimit", "settingsPoliceDefeatLimitMode", "policeDefeatLimit", "policeDefeatLimitMode"]
    ]) {
        // В input находим числовое поле, которое нужно отключать при автоматическом расчёте.
        const input = dialog.querySelector(`#${inputID}`);
        // Автоматический режим означает, что число рассчитает сервер. Старое ручное значение не должно сбивать с
        // толку.
        const modeSelect = dialog.querySelector(`#${modeID}`);
        input.value = settings[mode] === "manual" ? settings[setting] : "";
        modeSelect.value = settings[mode] === "manual" ? "manual" : "auto";
        input.disabled = modeSelect.value === "auto";
        input.required = !input.disabled;
        // При смене режима отключаем поле для автоматического значения или возвращаем ручной ввод. Значение не
        // возвращаем.
        modeSelect.addEventListener("change", () => {
            input.disabled = modeSelect.value === "auto";
            if (input.disabled) input.value = "";
            else if (!input.value) input.value = settings[setting] ?? "";
            input.required = !input.disabled;
        });
    }
    dialog.querySelector("#settingsMapInput").dataset.selectedName = String(roomSettings.map ?? room.map ?? "");
    dialog.querySelector("#settingsMapInput").addEventListener("change", () => { dialog.querySelector("#settingsMapInput").dataset.selectedName = ""; });
    // При нажатии сохранения собираем параметры комнаты и передаём серверу. Ответ придёт отдельным сообщением.
    dialog.querySelector("#deviceSettingsSave").addEventListener("click", () => {
        // Сначала показываем поле с недопустимым значением, чтобы не отправлять всю форму заново.
        for (const input of dialog.querySelectorAll("input[type=number], #settingsRoomName, #settingsMapInput")) {
            if (!input.checkValidity()) { input.reportValidity(); return; }
        }
        // При сохранении формы возвращает текущее значение поля с указанным идентификатором.
        const value = id => dialog.querySelector(`#${id}`).value;
        // При чтении числовой настройки возвращает режим выбора и соответствующее значение.
        const settingValue = (inputID, modeID, key) => {
            // Для автоматических правил важен режим расчёта, а для ручных нужно передать ещё и выбранное число.
            const mode = value(modeID);
            return { mode, value: mode === "manual" ? Number(value(inputID)) : Number(settings[key]) || 1 };
        };
        // Три полицейских параметра настраиваются независимо друг от друга.
        const departments = settingValue("settingsPoliceDepartments", "settingsPoliceDepartmentsMode", "policeDepartments");
        const raid = settingValue("settingsPoliceRaid", "settingsPoliceRaidMode", "policeRaid");
        // В defeat запоминаем режим и выбранный предел числа полицейских объектов для поражения.
        const defeat = settingValue("settingsPoliceDefeatLimit", "settingsPoliceDefeatLimitMode", "policeDefeatLimit");
        // Собираем порядок, участвующие аккаунты, ресурсы и цены для одной согласованной партии.
        const gameSettings = {
            ...settings, phaseOrder, roomPlayerOrder: playerOrder, playerOrder: playerOrder.filter(id => playingPlayerIDs.has(Number(id))),
            playingPlayerIDs: playerOrder.filter(id => playingPlayerIDs.has(Number(id))), playerOrderMode: value("settingsPlayerOrderMode"),
            startingTerritoryMode: value("settingsStartingTerritoryMode"),
            startingMoney: Number(value("settingsStartingMoney")), initialBandits: Number(value("settingsInitialBandits")),
            policeDepartments: departments.value, policeDepartmentsMode: departments.mode,
            policeDepartmentCaptureRule: dialog.querySelector('input[name="settingsPoliceDepartmentCaptureRule"]:checked').value,
            policeBandits: Number(value("settingsPoliceBandits")), policeRaid: raid.value, policeRaidMode: raid.mode,
            policeDefeatLimit: defeat.value, policeDefeatLimitMode: defeat.mode,
            gloryToWin: Number(value("settingsGloryToWin")), questHandSize: Number(value("settingsQuestHandSize")),
            policeStationGlory: Number(value("settingsPoliceStationGlory")),
            policeDepartmentGlory: Number(value("settingsPoliceDepartmentGlory")),
            prices: { banditsPrice: Number(value("settingsBanditsPrice")), generalsPrice: Number(value("settingsGeneralsPrice")),
                monopolyPrice: Number(value("settingsMonopolyPrice")), territoriesPrice: Number(value("settingsTerritoriesPrice")) }
        };
        // Изменения правил отправятся вместе с названием, картой и ограничением числа мест для этого стола.
        const payload = { roomID: currentRoomID, name: value("settingsRoomName").trim(), mapID: value("settingsMapInput"),
            maxPlayers: Number(value("settingsMaxPlayers")), removePassword: dialog.querySelector("#settingsRemovePassword").checked,
            newPassword: value("settingsNewPassword"), gameSettings,
            playerColors: [...playerColors].map(([playerID, color]) => ({ playerID, color })) };
        // Даже если отдельные поля верны, вся выбранная группа должна поместиться в комнате.
        if (playingPlayerIDs.size > payload.maxPlayers) { dialog.querySelector("#deviceSettingsStatus").textContent = "Число выбранных игроков превышает установленный максимум."; return; }
        if (!payload.name) { dialog.querySelector("#deviceSettingsStatus").textContent = "Введите название комнаты."; return; }
        if (!payload.mapID) { dialog.querySelector("#deviceSettingsStatus").textContent = "Выберите карту."; return; }
        // При отсутствии связи не считаем изменения сохранёнными. В форме остаются введённые значения.
        const saveButton = dialog.querySelector("#deviceSettingsSave");
        if (!sendtoServer("updateRoomSettings", payload, Number(currentRoomAdminID))) {
            dialog.querySelector("#deviceSettingsStatus").textContent = "Нет соединения с сервером.";
        // Пока ждём подтверждение, защищаемся от двойного нажатия. Через десять секунд можно повторить попытку, если
        // окно ещё открыто.
        } else {
            saveButton.disabled = true;
            dialog.querySelector("#deviceSettingsStatus").textContent = "Сохраняем…";
            window.setTimeout(() => { if (saveButton.isConnected) saveButton.disabled = false; }, 10000);
        }
    });
    document.body.append(overlay, dialog);
    // В список выбора могут попасть лишь доступные на сервере карты.
    if (!sendtoServer("requestMapsList")) dialog.querySelector("#settingsMapInput").replaceChildren(new Option(room.map || "Карта", ""));
}

// При построении формы возвращает разметку переключателя режима и поля с числовыми границами.
function numberSettingMarkup(label, inputID, value, mode, min, max) {
    // У числа и режима разные поля, чтобы можно было вернуть автоматический расчёт.
    const modeID = `${inputID}Mode`;
    // Возвращаем подпись, выбор ручного или автоматического режима и числовое поле с указанными нижней и верхней
    // границами.
    return `<label>${label}<select id="${modeID}"><option value="auto">Автоматически</option><option value="manual">Задать вручную</option></select><input id="${inputID}" type="number" min="${min}" max="${max}" step="1" value="${escapeAttr(mode === "manual" ? value : "")}" required disabled></label>`;
}

// Перед вставкой текста в атрибут возвращает строку с заменёнными специальными символами.
function escapeAttr(value) {
    // Кавычки и знаки разметки в названии должны остаться частью текста при подстановке в форму.
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

// При ответе на действие показывает пользователю короткое сообщение. Значение не возвращает.
function showInlineMessage(message) {
    // Короткое уведомление не требует уходить с текущего экрана или прерывать ход.
    document.getElementById("deviceInlineMessage")?.remove();
    const node = document.createElement("div");
    node.id = "deviceInlineMessage";
    node.className = "deviceInlineMessage";
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 4000);
}

