import { SERVER_HTTP, SERVER_SOCKET } from "./clientConfig.js";
import { client_AntwortFromServer } from "./clientRequestFromServer.js";
import { createLoginScreen } from "./ui/clientLoginScreen.js";

const DEVICE_ACCOUNTS_KEY = "deviceAccounts";
export let playerToken = localStorage.getItem("playerToken");

let primarySocket = null;
let primaryPlayerID = null;
let reconnectTimer = null;
const socketsByPlayer = new Map();
const connectingSecondary = new Set();

export function getDeviceAccounts() {
    try {
        const saved = JSON.parse(localStorage.getItem(DEVICE_ACCOUNTS_KEY) || "[]");
        if (Array.isArray(saved) && saved.length) return saved;
    } catch {}
    const savedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    return playerToken && savedPlayerID
        ? [{ playerID: savedPlayerID, label: `Игрок ${savedPlayerID}`, token: playerToken, primary: true }]
        : [];
}

export function getPrimaryDeviceAccountID() {
    if (primaryPlayerID) return Number(primaryPlayerID);
    const savedPrimary = getDeviceAccounts().find(account => account.primary);
    return Number(savedPrimary?.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null")) || null;
}

function saveDeviceAccounts(accounts) {
    const unique = new Map();
    for (const account of accounts) {
        const id = Number(account.playerID);
        if (!id) continue;
        unique.set(id, { ...account, playerID: id });
    }
    const normalized = [...unique.values()];
    localStorage.setItem(DEVICE_ACCOUNTS_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent("device-accounts-updated", { detail: normalized }));
    return normalized;
}

function notifyAccountError(text) {
    window.dispatchEvent(new CustomEvent("device-account-error", { detail: text }));
}

function handleSessionRevoked(playerID, socket, reason = "") {
    const id = Number(playerID);
    if (id && (id === Number(primaryPlayerID) || socket === primarySocket)) {
        notifyAccountError(reason === "primary-session-started"
            ? "Основная сессия этого аккаунта открыта на другом устройстве. Здесь выполнен выход."
            : "Аккаунт подключён из другой сессии. Здесь выполнен выход.");
        logoutDeviceAccount(id);
        return;
    }
    const savedAccount = getDeviceAccounts().find(account => Number(account.playerID) === id);
    if (id && savedAccount) {
        if (!savedAccount.primary) logoutDeviceAccount(id);
        else {
            if (socketsByPlayer.get(id) === socket) socketsByPlayer.delete(id);
            if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
        }
        notifyAccountError(reason === "primary-session-started"
            ? "Аккаунт стал основным на другом устройстве. Дополнительный вход здесь закрыт."
            : "Аккаунт подключён из другой сессии. Дополнительный вход здесь закрыт.");
    }
}

export function connectToServer() {
    if (primarySocket && (primarySocket.readyState === WebSocket.OPEN || primarySocket.readyState === WebSocket.CONNECTING)) return;
    console.log("Connecting primary account...");
    primarySocket = new WebSocket(SERVER_SOCKET);
    primarySocket.onopen = () => {
        console.log("Primary WebSocket connected");
        if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
        authoriseOnServer();
    };
    primarySocket.onmessage = event => {
        const data = JSON.parse(event.data);
        if (data.command === "sessionRevoked") {
            handleSessionRevoked(Number(data.playerID ?? primaryPlayerID), primarySocket, data.reason);
            return;
        }
        client_AntwortFromServer(data, { playerID: primaryPlayerID, primary: true });
    };
    primarySocket.onclose = () => {
        console.log("Primary WebSocket disconnected");
        if (!reconnectTimer) reconnectTimer = setInterval(connectToServer, 3000);
    };
    primarySocket.onerror = error => console.error(error);
}

export function updateToken(token) {
    playerToken = token;
    localStorage.setItem("playerToken", token);
}

export function registerPrimaryAccount(playerID) {
    primaryPlayerID = Number(playerID);
    localStorage.setItem("activePlayer", JSON.stringify(primaryPlayerID));
    socketsByPlayer.set(primaryPlayerID, primarySocket);
    const accounts = getDeviceAccounts().map(account => ({ ...account, primary: Number(account.playerID) === primaryPlayerID }));
    const existing = accounts.find(account => Number(account.playerID) === primaryPlayerID);
    if (existing) existing.token = playerToken;
    else accounts.unshift({ playerID: primaryPlayerID, label: `Игрок ${primaryPlayerID}`, token: playerToken, primary: true });
    saveDeviceAccounts(accounts);
    connectSavedAccounts();
}

function connectSavedAccounts() {
    for (const account of getDeviceAccounts()) {
        if (Number(account.playerID) === Number(primaryPlayerID)) continue;
        connectStoredAccount(account);
    }
}

function connectStoredAccount(account) {
    const playerID = Number(account.playerID);
    const existing = socketsByPlayer.get(playerID);
    if ((existing && existing.readyState <= WebSocket.OPEN) || connectingSecondary.has(playerID) || !account.token) return;
    openSecondarySocket({ ...account, playerID });
}

function openSecondarySocket(account) {
    const playerID = Number(account.playerID);
    connectingSecondary.add(playerID);
    const socket = new WebSocket(SERVER_SOCKET);
    let authenticated = false;
    socket.onopen = () => socket.send(JSON.stringify({
        command: "authoriseOnServer", data: { token: account.token, sessionRole: "secondary" }
    }));
    socket.onmessage = event => {
        const input = JSON.parse(event.data);
        if (input.command === "sessionRevoked") {
            handleSessionRevoked(playerID, socket, input.reason);
            return;
        }
        if (input.command === "sessionConflict") {
            if (getDeviceAccounts().some(item => Number(item.playerID) === playerID)) logoutDeviceAccount(playerID);
            notifyAccountError(`Аккаунт ${account.label ?? playerID} уже открыт как основной. Дополнительный вход закрыт.`);
            if (socket.readyState === WebSocket.OPEN) socket.close();
            return;
        }
        if (input.command === "auth" && input.success) {
            authenticated = true;
            socketsByPlayer.set(playerID, socket);
            connectingSecondary.delete(playerID);
            const activeRoom = JSON.parse(localStorage.getItem("activeRoom") || "null");
            if (activeRoom?.id) socket.send(JSON.stringify({ command: "requestQuestHand", data: { roomID: activeRoom.id } }));
            return;
        }
        if (input.command === "errAuth") {
            connectingSecondary.delete(playerID);
            notifyAccountError(`Не удалось восстановить сеанс игрока ${account.label ?? playerID}.`);
            return;
        }
        if (authenticated) client_AntwortFromServer(input, { playerID, primary: false });
    };
    socket.onclose = () => {
        if (socketsByPlayer.get(playerID) === socket) socketsByPlayer.delete(playerID);
        connectingSecondary.delete(playerID);
    };
    socket.onerror = () => notifyAccountError(`Нет соединения для аккаунта ${account.label ?? playerID}.`);
}

export function addDeviceAccount(login, password) {
    const socket = new WebSocket(SERVER_SOCKET);
    const context = { socket, login, playerID: null, token: null, authenticated: false, intentionalClose: false };
    socket.onopen = () => socket.send(JSON.stringify({ command: "loginOnServer", data: { login, password } }));
    socket.onmessage = event => {
        const input = JSON.parse(event.data);
        if (input.command === "token") {
            context.token = input.token;
            context.playerID = Number(input.playerID) || null;
            if (context.playerID && getDeviceAccounts().some(item => Number(item.playerID) === context.playerID)) {
                context.intentionalClose = true;
                socket.close();
                notifyAccountError("Этот аккаунт уже добавлен на устройство.");
                return;
            }
            socket.send(JSON.stringify({ command: "authoriseOnServer", data: { token: input.token, sessionRole: "secondary" } }));
            return;
        }
        if (input.command === "sessionConflict") {
            context.intentionalClose = true;
            socket.close();
            notifyAccountError("Этот аккаунт уже используется как основной на другом устройстве. Дополнительный вход отменён.");
            return;
        }
        if (input.command === "sessionRevoked") {
            const revokedID = Number(input.playerID ?? context.playerID);
            const wasSavedAccount = getDeviceAccounts().some(item => Number(item.playerID) === revokedID);
            handleSessionRevoked(revokedID, socket, input.reason);
            if (!wasSavedAccount) {
                notifyAccountError("Вход как дополнительный аккаунт закрыт: игрок уже вошёл как основной на другом устройстве.");
            }
            if (socket.readyState === WebSocket.OPEN) socket.close();
            return;
        }
        if (input.command === "auth" && input.success) {
            const id = Number(input.playerID);
            if (getDeviceAccounts().some(item => Number(item.playerID) === id)) {
                context.intentionalClose = true;
                socket.close();
                notifyAccountError("Этот аккаунт уже добавлен на устройство.");
                return;
            }
            context.playerID = id;
            context.authenticated = true;
            socketsByPlayer.set(id, socket);
            connectingSecondary.delete(id);
            const accounts = saveDeviceAccounts([...getDeviceAccounts(), {
                playerID: id, label: login, token: context.token, primary: false
            }]);
            window.dispatchEvent(new CustomEvent("device-account-added", { detail: accounts.find(item => item.playerID === id) }));
            return;
        }
        if (input.command === "errLogin" || input.command === "errAuth") {
            context.intentionalClose = true;
            socket.close();
            notifyAccountError(input.text || "Не удалось войти в этот аккаунт.");
            return;
        }
        if (context.authenticated) client_AntwortFromServer(input, { playerID: context.playerID, primary: false });
    };
    socket.onclose = () => {
        if (context.playerID && socketsByPlayer.get(context.playerID) === socket) socketsByPlayer.delete(context.playerID);
        if (context.playerID) connectingSecondary.delete(context.playerID);
    };
    socket.onerror = () => notifyAccountError("Не удалось подключиться к серверу.");
}

export function requestPrimaryLobby() {
    const primaryID = getPrimaryDeviceAccountID();
    if (!primaryID) return sendtoServer("requestLobby");
    sendtoServer("requestLobby", {}, primaryID);
}

export function sendtoServer(command, data = {}, targetPlayerID = null) {
    const playerID = Number(targetPlayerID ?? data.playerID ?? data.actorID ?? getPrimaryDeviceAccountID());
    const primaryID = Number(getPrimaryDeviceAccountID());
    const socket = socketsByPlayer.get(playerID) ?? (playerID === primaryID ? primarySocket : null);
    if (!socket || socket.readyState !== WebSocket.OPEN) {
        console.warn("Socket not connected for player", playerID);
        return false;
    }
    socket.send(JSON.stringify({ command, data }));
    return true;
}

export function sendtoAccount(playerID, command, data = {}) {
    return sendtoServer(command, { ...data, playerID: Number(playerID) }, playerID);
}

export function authoriseOnServer() {
    if (!playerToken) {
        createLoginScreen();
        return;
    }
    if (primarySocket?.readyState === WebSocket.OPEN) {
        primarySocket.send(JSON.stringify({ command: "authoriseOnServer", data: { token: playerToken, sessionRole: "primary" } }));
    }
}

export function logoutDeviceAccount(playerID) {
    const id = Number(playerID);
    const accounts = getDeviceAccounts();
    const account = accounts.find(item => Number(item.playerID) === id);
    if (!account) return;
    const socket = socketsByPlayer.get(id);
    if (socket && socket !== primarySocket) socket.close();
    socketsByPlayer.delete(id);
    let remaining = accounts.filter(item => Number(item.playerID) !== id);
    if (account.primary) {
        if (!remaining.length) return logoutAllDeviceAccounts();
        const promoted = remaining[0];
        remaining = remaining.map((item, index) => ({ ...item, primary: index === 0 }));
        playerToken = promoted.token;
        localStorage.setItem("playerToken", promoted.token);
        primaryPlayerID = null;
        if (primarySocket) { primarySocket.onclose = null; primarySocket.close(); primarySocket = null; }
        for (const [connectedID, connectedSocket] of socketsByPlayer) {
            connectedSocket.onclose = null;
            connectedSocket.close();
            socketsByPlayer.delete(connectedID);
        }
        localStorage.setItem("activePlayer", JSON.stringify(promoted.playerID));
        saveDeviceAccounts(remaining);
        connectToServer();
        return;
    }
    saveDeviceAccounts(remaining);
    if (Number(JSON.parse(localStorage.getItem("activePlayer") || "null")) === id) {
        const primary = remaining.find(item => item.primary) ?? remaining[0];
        localStorage.setItem("activePlayer", JSON.stringify(primary.playerID));
        window.dispatchEvent(new CustomEvent("device-active-account-changed", { detail: primary }));
    }
}

export function logoutAllDeviceAccounts() {
    if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
    for (const socket of new Set([primarySocket, ...socketsByPlayer.values()])) {
        if (socket) { socket.onclose = null; socket.close(); }
    }
    primarySocket = null;
    primaryPlayerID = null;
    socketsByPlayer.clear();
    localStorage.removeItem("playerToken");
    localStorage.removeItem("activePlayer");
    localStorage.removeItem("activeRoom");
    localStorage.removeItem(DEVICE_ACCOUNTS_KEY);
    playerToken = null;
    window.dispatchEvent(new CustomEvent("device-accounts-updated", { detail: [] }));
    window.dispatchEvent(new CustomEvent("device-accounts-logged-out"));
    createLoginScreen();
}

export function isConnected() { return primarySocket && primarySocket.readyState === WebSocket.OPEN; }

window.addEventListener("online", connectToServer);

