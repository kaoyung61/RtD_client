import {
    addDeviceAccount, getDeviceAccounts, logoutDeviceAccount,
    logoutAllDeviceAccounts, requestPrimaryLobby
} from "../clientNetwork.js";
import { sendtoServer } from "../clientNetwork.js";
import { createLobbyScreen } from "./clientLoginScreen.js";

let currentRoomID = null;
let currentRoomAdminID = null;
let currentUndoPhase = null;

export function initDeviceMenu() {
    if (document.getElementById("deviceTopBar")) return;
    const bar = document.createElement("header");
    bar.id = "deviceTopBar";
    bar.innerHTML = `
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
                    <button type="button" id="startNewGameMenuItem">Начать новую игру</button>
                    <button type="button" id="undoLastPhaseMenuItem" hidden>Отменить фазу</button>
                    <button type="button" id="deviceSettingsButton">Настройки</button>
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
    document.getElementById("deviceSettingsButton").addEventListener("click", showSettingsStub);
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

export function updateRoomAdminState(roomID, adminPlayerID) {
    currentRoomID = roomID == null ? null : Number(roomID);
    currentRoomAdminID = adminPlayerID == null ? null : Number(adminPlayerID);
    const questTopBar = document.getElementById("questTopBar");
    const gloryTopBar = document.getElementById("gloryTopBar");
    const statusTopBar = document.getElementById("statusTopBar");
    if (questTopBar) questTopBar.hidden = currentRoomID === null;
    if (gloryTopBar) gloryTopBar.hidden = currentRoomID === null;
    if (statusTopBar) statusTopBar.hidden = currentRoomID === null;
    if (currentRoomID === null) { closeQuestPanel(); closeGloryPanel(); closeStatusPanel(); }
    updateDeviceTopBar(JSON.parse(localStorage.getItem("activePlayer") || "null"));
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
    if (!window.confirm(`Отменить последнюю фазу ${labels[currentUndoPhase.phase]} и вернуть состояние к её началу?`)) return;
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

function showSettingsStub() {
    closeDeviceMenu();
    document.getElementById("deviceDialogOverlay")?.remove();
    document.getElementById("deviceDialog")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "deviceDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "deviceDialog";
    dialog.className = "deviceDialog";
    dialog.innerHTML = "<h2>Настройки</h2><p>Настройки появятся позже.</p><div class=\"deviceDialogActions\"><button type=\"button\" id=\"deviceSettingsClose\">Закрыть</button></div>";
    const close = () => { overlay.remove(); dialog.remove(); };
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#deviceSettingsClose").addEventListener("click", close);
    document.body.append(overlay, dialog);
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

