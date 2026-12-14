import {
    addDeviceAccount, getDeviceAccounts, logoutDeviceAccount,
    logoutAllDeviceAccounts, requestPrimaryLobby
} from "../clientNetwork.js";
import { sendtoServer } from "../clientNetwork.js";
import { createLobbyScreen } from "./clientLoginScreen.js";

let currentRoomID = null;
let currentRoomAdminID = null;
let currentUndoPhase = null;
let currentRoomSettings = null;
let currentRoomPlayers = [];
let currentRoomGameState = null;
let currentRoomNextGameConfig = null;
const PLAYER_COLOR_PALETTE = [
    { name: "Красный", value: "#e53935" }, { name: "Синий", value: "#2450d8" },
    { name: "Зелёный", value: "#43a047" }, { name: "Жёлтый", value: "#fdd835" },
    { name: "Фиолетовый", value: "#8e24aa" }, { name: "Оранжевый", value: "#fb8c00" },
    { name: "Бирюзовый", value: "#00acc1" }, { name: "Розовый", value: "#d81b60" },
    { name: "Коричневый", value: "#795548" }, { name: "Салатовый", value: "#c4c51c" },
    { name: "Серый", value: "#757575" }, { name: "Белый", value: "#eeeeee" }
];

export function initDeviceMenu() {
    if (document.getElementById("deviceTopBar")) return;
    const bar = document.createElement("header");
    bar.id = "deviceTopBar";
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
    const popoverBackdrop = document.createElement("div");
    popoverBackdrop.id = "topBarPopoverBackdrop";
    popoverBackdrop.hidden = true;
    popoverBackdrop.setAttribute("aria-hidden", "true");
    document.body.append(popoverBackdrop);
    popoverBackdrop.addEventListener("click", () => {
        closeQuestPanel();
        closeGloryPanel();
        closeStatusPanel();
    });

    document.getElementById("deviceMenuButton").addEventListener("click", event => {
        event.stopPropagation();
        closeQuestPanel(); closeGloryPanel(); closeStatusPanel();
        const panel = document.getElementById("deviceMenuPanel");
        const open = panel.classList.toggle("open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
    });
    document.getElementById("deviceAccountsMenuToggle").addEventListener("click", event => {
        event.stopPropagation();
        const submenu = document.getElementById("deviceAccountsSubmenu");
        const open = submenu.classList.toggle("open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
    });
    document.getElementById("questTopBarButton").addEventListener("click", event => {
        event.stopPropagation();
        closeGloryPanel(); closeStatusPanel(); closeDeviceMenu();
        const panel = document.getElementById("questPanel");
        const open = panel.classList.toggle("is-open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
        syncPopoverBackdrop();
    });
    document.getElementById("gloryTopBarButton").addEventListener("click", event => {
        event.stopPropagation();
        closeQuestPanel(); closeStatusPanel(); closeDeviceMenu();
        const panel = document.getElementById("gloryPanel");
        const open = panel.classList.toggle("is-open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
        syncPopoverBackdrop();
    });
    document.getElementById("statusTopBarButton").addEventListener("click", event => {
        event.stopPropagation();
        closeQuestPanel(); closeGloryPanel(); closeDeviceMenu();
        const panel = document.getElementById("statusPanel");
        const open = panel.classList.toggle("is-open");
        event.currentTarget.setAttribute("aria-expanded", String(open));
        syncPopoverBackdrop();
    });
    document.querySelectorAll("[data-status-tab]").forEach(button => button.addEventListener("click", () => {
        const selected = button.dataset.statusTab;
        document.querySelectorAll("[data-status-tab]").forEach(tab => {
            const active = tab === button;
            tab.classList.toggle("is-active", active);
            tab.setAttribute("aria-selected", String(active));
        });
        document.getElementById("statusPlayerContent").hidden = selected !== "player";
        document.getElementById("statusPoliceContent").hidden = selected !== "police";
    }));
    document.getElementById("roomAdminMenuToggle").addEventListener("click", event => {
        event.stopPropagation();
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
        const activeID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
        if (activeID) logoutDeviceAccount(activeID);
        closeDeviceMenu();
    });
    document.getElementById("logoutAllDeviceAccountsButton").addEventListener("click", logoutAllDeviceAccounts);
    document.getElementById("deviceSettingsButton").addEventListener("click", showRoomSettings);
    document.addEventListener("click", event => {
        if (!event.target.closest(".deviceMenu")) closeDeviceMenu();
        if (!event.target.closest(".questTopBar")) closeQuestPanel();
        if (!event.target.closest(".gloryTopBar")) closeGloryPanel();
        if (!event.target.closest(".statusTopBar")) closeStatusPanel();
    });
    window.addEventListener("device-accounts-updated", refreshDeviceMenu);
    window.addEventListener("device-accounts-logged-out", () => {
        document.getElementById("startScreen").style.display = "block";
        document.getElementById("gameScreen").style.display = "none";
    });
    window.addEventListener("device-active-account-changed", event => updateDeviceTopBar(event.detail?.playerID));
    window.addEventListener("device-account-error", event => showInlineMessage(event.detail || "Ошибка аккаунта."));
    window.addEventListener("room-action-error", event => {
        const status = document.getElementById("deviceSettingsStatus");
        const saveButton = document.getElementById("deviceSettingsSave");
        if (saveButton) saveButton.disabled = false;
        if (status) status.textContent = event.detail?.text ?? "Не удалось сохранить настройки.";
        else showInlineMessage(event.detail?.text ?? "Не удалось выполнить действие.");
    });
    window.addEventListener("room-settings-updated", event => {
        const room = event.detail?.room;
        if (room && Number(room.id) === Number(currentRoomID)) {
            if (event.detail?.nextGameConfig !== undefined) currentRoomNextGameConfig = event.detail.nextGameConfig;
            if (event.detail?.membersChanged) {
                if (document.getElementById("deviceDialog")?.classList.contains("roomSettingsDialog")) {
                    closeDeviceDialog();
                    showInlineMessage("Состав игроков изменился. Откройте настройки ещё раз.");
                }
            } else {
                closeDeviceDialog();
                showInlineMessage("Настройки комнаты сохранены.");
            }
        }
    });
    refreshDeviceMenu();
}

function closeDeviceMenu() {
    document.getElementById("deviceMenuPanel")?.classList.remove("open");
    document.getElementById("deviceAccountsSubmenu")?.classList.remove("open");
    document.getElementById("roomAdminSubmenu")?.classList.remove("open");
    document.getElementById("deviceMenuButton")?.setAttribute("aria-expanded", "false");
    document.getElementById("deviceAccountsMenuToggle")?.setAttribute("aria-expanded", "false");
    document.getElementById("roomAdminMenuToggle")?.setAttribute("aria-expanded", "false");
}

function closeQuestPanel() {
    document.getElementById("questPanel")?.classList.remove("is-open");
    document.getElementById("questTopBarButton")?.setAttribute("aria-expanded", "false");
    syncPopoverBackdrop();
}

function closeGloryPanel() {
    document.getElementById("gloryPanel")?.classList.remove("is-open");
    document.getElementById("gloryTopBarButton")?.setAttribute("aria-expanded", "false");
    syncPopoverBackdrop();
}

function closeStatusPanel() {
    document.getElementById("statusPanel")?.classList.remove("is-open");
    document.getElementById("statusTopBarButton")?.setAttribute("aria-expanded", "false");
    syncPopoverBackdrop();
}

function syncPopoverBackdrop() {
    const isOpen = document.getElementById("questPanel")?.classList.contains("is-open")
        || document.getElementById("gloryPanel")?.classList.contains("is-open")
        || document.getElementById("statusPanel")?.classList.contains("is-open");
    const backdrop = document.getElementById("topBarPopoverBackdrop");
    if (backdrop) backdrop.hidden = !isOpen;
}

function refreshDeviceMenu() {
    const accounts = getDeviceAccounts();
    const bar = document.getElementById("deviceTopBar");
    if (!bar) return;
    bar.classList.toggle("visible", accounts.length > 0);
    updateDeviceTopBar(JSON.parse(localStorage.getItem("activePlayer") || "null"));
}

export function updateDeviceTopBar(currentPlayerID = null) {
    const bar = document.getElementById("deviceTopBar");
    if (!bar) return;
    bar.dataset.playerId = currentPlayerID == null ? "" : String(currentPlayerID);
    bar.classList.toggle("visible", getDeviceAccounts().length > 0);
    const isRoomAdmin = currentRoomID !== null && currentRoomAdminID !== null
        && getDeviceAccounts().some(account => Number(account.playerID) === Number(currentRoomAdminID));
    const adminToggle = document.getElementById("roomAdminMenuToggle");
    const adminSubmenu = document.getElementById("roomAdminSubmenu");
    if (adminToggle) adminToggle.hidden = !isRoomAdmin;
    if (adminSubmenu) {
        adminSubmenu.hidden = !isRoomAdmin;
        if (!isRoomAdmin) adminSubmenu.classList.remove("open");
    }
    updateRoomPhaseUndo(currentUndoPhase);
}

export function updateRoomAdminState(roomID, adminPlayerID, gameSettings = null, players = null, gameState = null, nextGameConfig = undefined, roomMembers = null) {
    currentRoomID = roomID == null ? null : Number(roomID);
    currentRoomAdminID = adminPlayerID == null ? null : Number(adminPlayerID);
    if (gameSettings) currentRoomSettings = gameSettings;
    if (Array.isArray(roomMembers)) currentRoomPlayers = roomMembers;
    else if (Array.isArray(players) && currentRoomID !== null && currentRoomGameState?.activePhase === "lobby") currentRoomPlayers = players;
    if (gameState) currentRoomGameState = gameState;
    if (nextGameConfig !== undefined) currentRoomNextGameConfig = nextGameConfig;
    if (currentRoomID === null) {
        currentRoomSettings = null;
        currentRoomPlayers = [];
        currentRoomGameState = null;
        currentRoomNextGameConfig = null;
        closeDeviceDialog();
    }
    const questTopBar = document.getElementById("questTopBar");
    const gloryTopBar = document.getElementById("gloryTopBar");
    const statusTopBar = document.getElementById("statusTopBar");
    if (questTopBar) questTopBar.hidden = currentRoomID === null;
    if (gloryTopBar) gloryTopBar.hidden = currentRoomID === null;
    if (statusTopBar) statusTopBar.hidden = currentRoomID === null;
    if (currentRoomID === null) { closeQuestPanel(); closeGloryPanel(); closeStatusPanel(); }
    updateDeviceTopBar(JSON.parse(localStorage.getItem("activePlayer") || "null"));
}

export function isCurrentRoomAdmin() {
    return currentRoomID !== null && currentRoomAdminID !== null
        && getDeviceAccounts().some(account => Number(account.playerID) === Number(currentRoomAdminID));
}

export function updateRoomPhaseUndo(undoPhase = null) {
    currentUndoPhase = ["move", "hire"].includes(undoPhase?.phase) ? undoPhase : null;
    const button = document.getElementById("undoLastPhaseMenuItem");
    if (!button) return;
    const isRoomAdmin = currentRoomID !== null && currentRoomAdminID !== null
        && getDeviceAccounts().some(account => Number(account.playerID) === Number(currentRoomAdminID));
    const labels = { move: "движение", hire: "наём" };
    button.textContent = currentUndoPhase ? `Отменить фазу: ${labels[currentUndoPhase.phase]}` : "Отменить фазу";
    button.hidden = !isRoomAdmin || !currentUndoPhase;
}

function undoLastPhase() {
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === Number(currentRoomAdminID));
    const playerID = Number(adminAccount?.playerID);
    if (!currentRoomID || !playerID || !currentUndoPhase) return;
    const labels = { move: "движения", hire: "найма" };
    if (!window.confirm(`Отменить текущую фазу ${labels[currentUndoPhase.phase]} и вернуть состояние к её началу?`)) return;
    closeDeviceMenu();
    sendtoServer("undoLastPhase", { roomID: currentRoomID, playerID }, playerID);
}

function startNewGame() {
    const roomID = currentRoomID;
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === Number(currentRoomAdminID));
    const playerID = Number(adminAccount?.playerID);
    if (!roomID || !playerID) return;
    closeDeviceMenu();
    if (!window.confirm("Начать новую игру? Текущее состояние комнаты будет сброшено, затем игроки расставят бандитов, генералов и боссов.")) return;
    sendtoServer("startNewGame", { roomID, playerID }, playerID);
}

function showInviteDialog() {
    closeDeviceMenu();
    const room = JSON.parse(localStorage.getItem("activeRoom") || "null");
    if (!room || Number(room.id) !== Number(currentRoomID)) return;
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    dialog.innerHTML = `<h2>Пригласить игрока</h2><p>Комната №${Number(room.id)} · ${room.map || "—"}</p>
        <label>Логин игрока<input id="invitePlayerLogin" autocomplete="off"></label>
        <p id="roomInviteStatus" role="status"></p>
        <div class="deviceDialogActions"><button type="button" id="inviteDialogClose">Закрыть</button><button type="button" id="sendRoomInvite">Отправить</button></div>`;
    const close = () => { overlay.remove(); dialog.remove(); };
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#inviteDialogClose").addEventListener("click", close);
    dialog.querySelector("#sendRoomInvite").addEventListener("click", () => {
        const login = dialog.querySelector("#invitePlayerLogin").value.trim();
        if (!login) { dialog.querySelector("#roomInviteStatus").textContent = "Введите логин игрока."; return; }
        if (!sendtoServer("invitePlayer", { roomID: room.id, login })) dialog.querySelector("#roomInviteStatus").textContent = "Нет соединения с сервером.";
    });
    document.body.append(overlay, dialog);
}

window.addEventListener("room-invitation", event => {
    const invite = event.detail;
    if (!invite) return;
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    const overlay = document.createElement("div"); overlay.id = "deviceDialogOverlay"; overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section"); dialog.id = "deviceDialog"; dialog.className = "deviceDialog";
    dialog.innerHTML = "<h2>Приглашение в игру</h2><p></p><div class=\"deviceDialogActions\"><button id=\"declineRoomInvite\">Отклонить</button><button id=\"acceptRoomInvite\">Принять</button></div>";
    dialog.querySelector("p").textContent = invite.inviterName + " приглашает в «" + invite.roomName + "» · " + invite.map;
    const close = () => { overlay.remove(); dialog.remove(); };
    overlay.addEventListener("click", close); dialog.addEventListener("click", e => e.stopPropagation());
    for (const [selector, accept] of [["#acceptRoomInvite", true], ["#declineRoomInvite", false]]) {
        dialog.querySelector(selector).addEventListener("click", () => {
            const sent = sendtoServer("respondRoomInvite", {
                roomID: invite.roomID, inviteId: invite.inviteId, accept
            }, Number(invite.playerID));
            if (!sent) showInlineMessage("Нет соединения с аккаунтом, которому адресовано приглашение.");
            close();
        });
    }
    document.body.append(overlay, dialog);
});

window.addEventListener("room-invite-sent", event => showInlineMessage(event.detail?.text || "Приглашение отправлено."));

function showLobby() {
    closeDeviceMenu();
    updateRoomAdminState(null, null);
    document.getElementById("startScreen").style.display = "block";
    document.getElementById("gameScreen").style.display = "none";
    document.getElementById("GameStatus-text").textContent = "Лобби";
    createLobbyScreen([]);
    requestPrimaryLobby();
}

function showAddAccountDialog() {
    closeDeviceMenu();
    document.getElementById("deviceDialog")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    dialog.innerHTML = `
        <h2>Добавить игрока</h2>
        <label>Логин<input id="deviceAccountLogin" autocomplete="username"></label>
        <label>Пароль<input id="deviceAccountPassword" type="password" autocomplete="current-password"></label>
        <div class="deviceDialogActions"><button type="button" id="deviceAccountCancel">Отмена</button><button type="button" id="deviceAccountSubmit">Войти</button></div>`;
    const close = () => { overlay.remove(); dialog.remove(); };
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceAccountCancel").addEventListener("click", close);
    dialog.querySelector("#deviceAccountSubmit").addEventListener("click", () => {
        const login = dialog.querySelector("#deviceAccountLogin").value.trim();
        const password = dialog.querySelector("#deviceAccountPassword").value;
        if (!login || !password) return showInlineMessage("Введите логин и пароль.");
        dialog.querySelector("#deviceAccountSubmit").disabled = true;
        addDeviceAccount(login, password);
        close();
    });
    document.body.append(overlay, dialog);
}

function showDeviceAccountsDialog() {
    closeDeviceMenu();
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    const accounts = getDeviceAccounts();
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    dialog.innerHTML = "<h2>Аккаунты устройства</h2><div id=\"deviceAccountList\"></div><div class=\"deviceDialogActions\"><button type=\"button\" id=\"deviceAccountClose\">Закрыть</button></div>";
    const list = dialog.querySelector("#deviceAccountList");
    for (const account of accounts) {
        const row = document.createElement("div");
        row.className = "deviceAccountRow";
        const name = document.createElement("span");
        name.textContent = `${account.label || `Игрок ${account.playerID}`}${account.primary ? " · основной" : ""}`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Удалить";
        remove.addEventListener("click", () => {
            logoutDeviceAccount(account.playerID);
            row.remove();
            if (!getDeviceAccounts().length) { overlay.remove(); dialog.remove(); }
        });
        row.append(name, remove);
        list.append(row);
    }
    const close = () => { overlay.remove(); dialog.remove(); };
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceAccountClose").addEventListener("click", close);
    document.body.append(overlay, dialog);
}

function closeDeviceDialog() {
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
}

const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём" };

function showRoomSettings() {
    closeDeviceMenu();
    closeDeviceDialog();
    if (!isCurrentRoomAdmin()) return;
    const room = JSON.parse(localStorage.getItem("activeRoom") || "null");
    if (!room || Number(room.id) !== Number(currentRoomID) || !currentRoomSettings) {
        showInlineMessage("Сначала загрузите состояние комнаты.");
        return;
    }
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog roomSettingsDialog";
    const stagedConfig = currentRoomNextGameConfig;
    const roomSettings = stagedConfig ?? room;
    const settings = stagedConfig?.gameSettings ?? currentRoomSettings;
    const isLobby = currentRoomGameState?.activePhase === "lobby";
    const prices = settings.prices ?? {};
    dialog.innerHTML = `
        <h2>Настройки комнаты</h2>
        <p class="roomSettingsIntro">${isLobby ? "Изменения применятся сразу." : "Изменения вступят в силу при следующем запуске игры."}</p>
        <fieldset><legend>Комната</legend>
            <label>Название<input id="settingsRoomName" maxlength="40" required value="${escapeAttr(roomSettings.name ?? room.name ?? "")}"></label>
            <label>Карта<select id="settingsMapInput" required><option value="">Загружаем карты…</option></select></label>
            <label>Максимум играющих<select id="settingsMaxPlayers">${Array.from({ length: 7 }, (_, index) => {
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
    const close = closeDeviceDialog;
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceSettingsClose").addEventListener("click", close);
    dialog.querySelector("#adminEditGameFromSettings")?.addEventListener("click", () => {
        closeDeviceDialog();
        document.dispatchEvent(new Event("open-admin-game-editor"));
    });
    const phaseOrder = [...(settings.phaseOrder ?? ["balance", "move", "attack", "police", "hire"])];
    const departmentCaptureRule = ["random_territory", "same_district_other_territory", "replace_on_territory"].includes(settings.policeDepartmentCaptureRule)
        ? settings.policeDepartmentCaptureRule : "none";
    dialog.querySelector(`input[name="settingsPoliceDepartmentCaptureRule"][value="${departmentCaptureRule}"]`).checked = true;
    const playerOrder = [...(settings.roomPlayerOrder ?? settings.playerOrder ?? currentRoomPlayers.map(player => player.id))].map(Number);
    const playingPlayerIDs = new Set((settings.playingPlayerIDs ?? currentRoomPlayers.map(player => player.id)).map(Number));
    const playerColors = new Map(currentRoomPlayers.map(player => [Number(player.id), player.color ?? "#777777"]));
    const renderOrder = (list, values, names, key, movable = true) => {
        list.replaceChildren();
        values.forEach((value, index) => {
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
                label.addEventListener("click", () => {
                    dialog.querySelector(".playerColorPicker")?.remove();
                    const picker = document.createElement("div");
                    picker.className = "playerColorPicker";
                    picker.setAttribute("role", "group");
                    picker.setAttribute("aria-label", `Цвет игрока ${names(value)}`);
                    for (const color of PLAYER_COLOR_PALETTE) {
                        const swatch = document.createElement("button");
                        swatch.type = "button";
                        swatch.className = "playerColorSwatch";
                        swatch.style.setProperty("--player-swatch", color.value);
                        swatch.setAttribute("aria-label", color.name);
                        swatch.title = color.name;
                        swatch.setAttribute("aria-pressed", String(playerColors.get(Number(value)).toLowerCase() === color.value));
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
                const active = document.createElement("input");
                active.type = "checkbox";
                active.checked = playingPlayerIDs.has(Number(value));
                active.setAttribute("aria-label", `${names(value)} участвует в игре`);
                active.addEventListener("change", () => {
                    if (active.checked) playingPlayerIDs.add(Number(value));
                    else playingPlayerIDs.delete(Number(value));
                    label.style.opacity = active.checked ? "1" : ".45";
                    updateActivePlayerCount();
                });
                label.style.opacity = active.checked ? "1" : ".45";
                row.append(active, label);
            } else {
                const label = document.createElement("span");
                label.textContent = names(value);
                row.append(label);
            }
            if (movable) {
                for (const [direction, glyph, title] of [[-1, "↑", "Выше"], [1, "↓", "Ниже"]]) {
                    const button = document.createElement("button");
                    button.type = "button"; button.textContent = glyph; button.title = title;
                    button.disabled = index + direction < 0 || index + direction >= values.length;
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
    const playerName = id => currentRoomPlayers.find(player => Number(player.id) === Number(id))?.name ?? `Игрок ${id}`;
    const activeCountStatus = document.createElement("p");
    activeCountStatus.className = "settingsHint";
    activeCountStatus.id = "settingsActivePlayerCount";
    dialog.querySelector("#settingsPlayerOrder").before(activeCountStatus);
    const updateActivePlayerCount = () => {
        const maximum = Number(dialog.querySelector("#settingsMaxPlayers").value);
        activeCountStatus.textContent = `В следующей игре участвуют: ${playingPlayerIDs.size} из ${currentRoomPlayers.length} (максимум ${maximum})`;
        activeCountStatus.style.color = playingPlayerIDs.size >= 2 && playingPlayerIDs.size <= maximum ? "" : "#ff8b82";
    };
    renderOrder(dialog.querySelector("#settingsPlayerOrder"), playerOrder, playerName, "player", settings.playerOrderMode !== "random");
    updateActivePlayerCount();
    dialog.querySelector("#settingsMaxPlayers").addEventListener("change", updateActivePlayerCount);
    renderOrder(dialog.querySelector("#settingsPhaseOrder"), phaseOrder, phase => phaseLabels[phase] ?? phase, "phase");
    dialog.querySelector("#settingsPlayerOrderMode").value = settings.playerOrderMode === "random" ? "random" : "manual";
    dialog.querySelector("#settingsPlayerOrderMode").addEventListener("change", event => renderOrder(
        dialog.querySelector("#settingsPlayerOrder"), playerOrder, playerName, "player", event.target.value === "manual"));
    dialog.querySelector("#settingsStartingTerritoryMode").value = settings.startingTerritoryMode === "playerChoice" ? "playerChoice" : "random";
    for (const [inputID, modeID, setting, mode] of [
        ["settingsPoliceDepartments", "settingsPoliceDepartmentsMode", "policeDepartments", "policeDepartmentsMode"],
        ["settingsPoliceRaid", "settingsPoliceRaidMode", "policeRaid", "policeRaidMode"],
        ["settingsPoliceDefeatLimit", "settingsPoliceDefeatLimitMode", "policeDefeatLimit", "policeDefeatLimitMode"]
    ]) {
        const input = dialog.querySelector(`#${inputID}`);
        const modeSelect = dialog.querySelector(`#${modeID}`);
        input.value = settings[mode] === "manual" ? settings[setting] : "";
        modeSelect.value = settings[mode] === "manual" ? "manual" : "auto";
        input.disabled = modeSelect.value === "auto";
        input.required = !input.disabled;
        modeSelect.addEventListener("change", () => {
            input.disabled = modeSelect.value === "auto";
            if (input.disabled) input.value = "";
            else if (!input.value) input.value = settings[setting] ?? "";
            input.required = !input.disabled;
        });
    }
    dialog.querySelector("#settingsMapInput").dataset.selectedName = String(roomSettings.map ?? room.map ?? "");
    dialog.querySelector("#settingsMapInput").addEventListener("change", () => { dialog.querySelector("#settingsMapInput").dataset.selectedName = ""; });
    dialog.querySelector("#deviceSettingsSave").addEventListener("click", () => {
        for (const input of dialog.querySelectorAll("input[type=number], #settingsRoomName, #settingsMapInput")) {
            if (!input.checkValidity()) { input.reportValidity(); return; }
        }
        const value = id => dialog.querySelector(`#${id}`).value;
        const settingValue = (inputID, modeID, key) => {
            const mode = value(modeID);
            return { mode, value: mode === "manual" ? Number(value(inputID)) : Number(settings[key]) || 1 };
        };
        const departments = settingValue("settingsPoliceDepartments", "settingsPoliceDepartmentsMode", "policeDepartments");
        const raid = settingValue("settingsPoliceRaid", "settingsPoliceRaidMode", "policeRaid");
        const defeat = settingValue("settingsPoliceDefeatLimit", "settingsPoliceDefeatLimitMode", "policeDefeatLimit");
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
        const payload = { roomID: currentRoomID, name: value("settingsRoomName").trim(), mapID: value("settingsMapInput"),
            maxPlayers: Number(value("settingsMaxPlayers")), removePassword: dialog.querySelector("#settingsRemovePassword").checked,
            newPassword: value("settingsNewPassword"), gameSettings,
            playerColors: [...playerColors].map(([playerID, color]) => ({ playerID, color })) };
        if (playingPlayerIDs.size > payload.maxPlayers) { dialog.querySelector("#deviceSettingsStatus").textContent = "Число выбранных игроков превышает установленный максимум."; return; }
        if (!payload.name) { dialog.querySelector("#deviceSettingsStatus").textContent = "Введите название комнаты."; return; }
        if (!payload.mapID) { dialog.querySelector("#deviceSettingsStatus").textContent = "Выберите карту."; return; }
        const saveButton = dialog.querySelector("#deviceSettingsSave");
        if (!sendtoServer("updateRoomSettings", payload, Number(currentRoomAdminID))) {
            dialog.querySelector("#deviceSettingsStatus").textContent = "Нет соединения с сервером.";
        } else {
            saveButton.disabled = true;
            dialog.querySelector("#deviceSettingsStatus").textContent = "Сохраняем…";
            window.setTimeout(() => { if (saveButton.isConnected) saveButton.disabled = false; }, 10000);
        }
    });
    document.body.append(overlay, dialog);
    if (!sendtoServer("requestMapsList")) dialog.querySelector("#settingsMapInput").replaceChildren(new Option(room.map || "Карта", ""));
}

function numberSettingMarkup(label, inputID, value, mode, min, max) {
    const modeID = `${inputID}Mode`;
    return `<label>${label}<select id="${modeID}"><option value="auto">Автоматически</option><option value="manual">Задать вручную</option></select><input id="${inputID}" type="number" min="${min}" max="${max}" step="1" value="${escapeAttr(mode === "manual" ? value : "")}" required disabled></label>`;
}

function escapeAttr(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function showInlineMessage(message) {
    document.getElementById("deviceInlineMessage")?.remove();
    const node = document.createElement("div");
    node.id = "deviceInlineMessage";
    node.className = "deviceInlineMessage";
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 4000);
}

