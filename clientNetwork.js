// Связь браузера с сервером. У каждого вошедшего игрока своё постоянное соединение WebSocket, даже на одном
// устройстве.
// Подключаем адреса сервера из ./clientConfig.js.
import { SERVER_HTTP, SERVER_SOCKET } from "./clientConfig.js";
// Сообщения постоянного соединения доставляют изменения карты и личные ответы без обновления страницы.
import { client_AntwortFromServer } from "./clientRequestFromServer.js";
import { createLoginScreen } from "./ui/clientLoginScreen.js";

// По одному ключу браузер восстанавливает список аккаунтов, которые раньше добавили на этом устройстве.
const DEVICE_ACCOUNTS_KEY = "deviceAccounts";
// playerToken — сохранённый ключ для повторного входа.
export let playerToken = localStorage.getItem("playerToken");

// Основное подключение открывает список комнат. Его владелец может отличаться от игрока, который сейчас
// ходит.
let primarySocket = null;
// primaryPlayerID — номер основного аккаунта устройства.
let primaryPlayerID = null;
// После обрыва связи нужен один повторный запуск. Дополнительные подключения учитываем отдельно по игрокам.
let reconnectTimer = null;
// socketsByPlayer — соединения по номерам аккаунтов устройства.
const socketsByPlayer = new Map();
// connectingSecondary — дополнительные аккаунты, для которых вход уже начался.
const connectingSecondary = new Set();

// При запуске или смене игрока читает сохранённые аккаунты. Возвращает список, в том числе из старого одиночного
// входа, либо пустой список.
export function getDeviceAccounts() {
    // Если список аккаунтов на устройстве ещё не создан или не читается, вход должен оставаться доступным.
    try {
        // В saved читаем сохранённые аккаунты. Если записи ещё нет, разбираем текст пустого списка.
        const saved = JSON.parse(localStorage.getItem(DEVICE_ACCOUNTS_KEY) || "[]");
        // Если в хранилище уже есть непустой список, возвращаем его без восстановления старого одиночного входа.
        if (Array.isArray(saved) && saved.length) return saved;
    } catch {}
    // В savedPlayerID берём номер активного игрока из старого формата хранения аккаунта в браузере.
    const savedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    // Для восстановления прежнего входа нужны одновременно ключ и номер игрока.
    return playerToken && savedPlayerID
        // Возвращаем список из одного основного аккаунта с прежним ключом и подписью по номеру.
        ? [{ playerID: savedPlayerID, label: `Игрок ${savedPlayerID}`, token: playerToken, primary: true }]
        // Если не хватает ключа или номера игрока, возвращаем пустой список.
        : [];
}

// Перед выбором соединения возвращает номер основного аккаунта из памяти или хранилища браузера либо null.
export function getPrimaryDeviceAccountID() {
    // Пока основное соединение не подтвердилось, его владельца можно узнать по сохранённой отметке.
    if (primaryPlayerID) return Number(primaryPlayerID);
    const savedPrimary = getDeviceAccounts().find(account => account.primary);
    return Number(savedPrimary?.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null")) || null;
}

// При изменении аккаунтов удаляет повторы по номеру, сохраняет список и уведомляет меню. Возвращает сохранённый
// список.
function saveDeviceAccounts(accounts) {
    // Одному игроку оставляем одну запись, даже если его добавляли дважды. Без номера определить владельца
    // нельзя.
    const unique = new Map();
    for (const account of accounts) {
        const id = Number(account.playerID);
        if (!id) continue;
        unique.set(id, { ...account, playerID: id });
    }
    // Сохраняем обновлённый список до оповещения меню, чтобы кнопки сразу показывали доступные аккаунты.
    const normalized = [...unique.values()];
    localStorage.setItem(DEVICE_ACCOUNTS_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent("device-accounts-updated", { detail: normalized }));
    // Возвращаем именно тот состав, который устройство восстановит после перезагрузки.
    return normalized;
}

// При проблеме с входом передаёт текст ошибки окнам, которые слушают это событие. Значение не возвращает.
function notifyAccountError(text) {
    // Ошибка дополнительного входа должна попасть в уже открытое окно аккаунтов.
    window.dispatchEvent(new CustomEvent("device-account-error", { detail: text }));
}

// Когда сервер отменил сеанс, закрывает соответствующий вход на устройстве и объясняет причину. Значение не
// возвращает.
function handleSessionRevoked(playerID, socket, reason = "") {
    // Когда основной сеанс перенесён на другое устройство, объясняем причину выхода и прекращаем посылать приказы
    // от прежнего владельца.
    const id = Number(playerID);
    if (id && (id === Number(primaryPlayerID) || socket === primarySocket)) {
        notifyAccountError(reason === "primary-session-started"
            ? "Основная сессия этого аккаунта открыта на другом устройстве. Здесь выполнен выход."
            : "Аккаунт подключён из другой сессии. Здесь выполнен выход.");
        logoutDeviceAccount(id);
        return;
    }
    // Если отключили дополнительного игрока, оставляем открытыми соединения остальных.
    const savedAccount = getDeviceAccounts().find(account => Number(account.playerID) === id);
    if (id && savedAccount) {
        if (!savedAccount.primary) logoutDeviceAccount(id);
        else {
            // Закрываем только прежний канал. Новый вход того же игрока мог уже успеть открыться.
            if (socketsByPlayer.get(id) === socket) socketsByPlayer.delete(id);
            if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
        }
        notifyAccountError(reason === "primary-session-started"
            ? "Аккаунт стал основным на другом устройстве. Дополнительный вход здесь закрыт."
            : "Аккаунт подключён из другой сессии. Дополнительный вход здесь закрыт.");
    }
}

// При запуске и после обрыва открывает основное соединение с сервером и назначает обработчики ответов. Значение
// не возвращает.
export function connectToServer() {
    // Повторное нажатие или восстановление сети не должно создать ещё одно основное соединение.
    if (primarySocket && (primarySocket.readyState === WebSocket.OPEN || primarySocket.readyState === WebSocket.CONNECTING)) return;
    console.log("Connecting primary account...");
    primarySocket = new WebSocket(SERVER_SOCKET);
    // После открытия основного соединения отменяем повторные попытки и отправляем ключ входа. Возвращать результат
    // браузеру не нужно.
    primarySocket.onopen = () => {
        // Соединение открыто. Записываем это перед проверкой ключа входа.
        console.log("Primary WebSocket connected");
        // Когда связь появилась, останавливаем попытки подключения. Иначе таймер продолжит открывать новые каналы.
        if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
        authoriseOnServer();
    };
    // При каждом сообщении основного аккаунта проверяем, не отозван ли сеанс, затем направляем ответ клиенту.
    // Результат браузер не использует.
    primarySocket.onmessage = event => {
        // Сначала учитываем отзыв сеанса. Старое соединение уже не вправе обновлять игру.
        const data = JSON.parse(event.data);
        if (data.command === "sessionRevoked") {
            handleSessionRevoked(Number(data.playerID ?? primaryPlayerID), primarySocket, data.reason);
            return;
        }
        client_AntwortFromServer(data, { playerID: primaryPlayerID, primary: true });
    };
    // При разрыве основного соединения назначаем повторные попытки входа. Результат браузер не использует.
    primarySocket.onclose = () => {
        console.log("Primary WebSocket disconnected");
        // Если повторное подключение ещё не запланировано, пробуем снова каждые три секунды.
        if (!reconnectTimer) reconnectTimer = setInterval(connectToServer, 3000);
    };
    primarySocket.onerror = error => console.error(error);
}

// После успешной проверки пароля сохраняет ключ входа в памяти и в браузере. Значение не возвращает.
export function updateToken(token) {
    playerToken = token;
    // Ключ нужен для входа после перезагрузки страницы, когда пароль больше не хранится в форме.
    localStorage.setItem("playerToken", token);
}

// После подтверждения входа связывает основной аккаунт с соединением и обновляет список устройства. Значение не
// возвращает.
export function registerPrimaryAccount(playerID) {
    primaryPlayerID = Number(playerID);
    // Сразу после входа выбираем основной аккаунт. Позже при передаче хода выбор может измениться.
    localStorage.setItem("activePlayer", JSON.stringify(primaryPlayerID));
    socketsByPlayer.set(primaryPlayerID, primarySocket);
    // Для знакомого аккаунта обновляем ключ, сохраняя одну запись в меню.
    const accounts = getDeviceAccounts().map(account => ({ ...account, primary: Number(account.playerID) === primaryPlayerID }));
    const existing = accounts.find(account => Number(account.playerID) === primaryPlayerID);
    if (existing) existing.token = playerToken;
    // Если аккаунта ещё не было, вставляем его первым вместе с ключом, подписью и отметкой основного входа.
    else accounts.unshift({ playerID: primaryPlayerID, label: `Игрок ${primaryPlayerID}`, token: playerToken, primary: true });
    saveDeviceAccounts(accounts);
    connectSavedAccounts();
}

// После входа основного игрока начинает подключение остальных сохранённых аккаунтов. Значение не возвращает.
function connectSavedAccounts() {
    // Основной игрок уже подключён. Для остальных восстанавливаем собственные каналы личных событий.
    for (const account of getDeviceAccounts()) {
        if (Number(account.playerID) === Number(primaryPlayerID)) continue;
        connectStoredAccount(account);
    }
}

// При восстановлении аккаунта проверяет, не идёт ли уже подключение, и запускает его. Значение не возвращает.
function connectStoredAccount(account) {
    // Пока соединение игрока открывается или уже работает, второе ему не нужно.
    const playerID = Number(account.playerID);
    const existing = socketsByPlayer.get(playerID);
    // Останавливаемся, если соединение открыто или открывается, повторный вход уже запущен либо у аккаунта нет
    // ключа.
    if ((existing && existing.readyState <= WebSocket.OPEN) || connectingSecondary.has(playerID) || !account.token) return;
    openSecondarySocket({ ...account, playerID });
}

// Для дополнительного аккаунта открывает отдельное соединение и проходит вход по сохранённому ключу. Значение не
// возвращает.
function openSecondarySocket(account) {
    // Дополнительный игрок подтверждает свою личность отдельно, чтобы его команды не шли от имени основного.
    const playerID = Number(account.playerID);
    connectingSecondary.add(playerID);
    const socket = new WebSocket(SERVER_SOCKET);
    let authenticated = false;
    // После открытия дополнительного соединения отправляем сохранённый ключ и обозначение дополнительного входа.
    // Ответ придёт отдельным сообщением.
    socket.onopen = () => socket.send(JSON.stringify({
        command: "authoriseOnServer", data: { token: account.token, sessionRole: "secondary" }
    }));
    // При сообщении дополнительного аккаунта проверяем результат входа или передаём данные игры с его номером.
    // Возвращать значение не нужно.
    socket.onmessage = event => {
        // Проверяем отзыв доступа до обработки карты или заданий на этом соединении.
        const input = JSON.parse(event.data);
        if (input.command === "sessionRevoked") {
            handleSessionRevoked(playerID, socket, input.reason);
            return;
        }
        // Конфликт с основным входом закрывает дополнительный канал. Оставляем игру на устройстве, где участник вошёл
        // первым.
        if (input.command === "sessionConflict") {
            if (getDeviceAccounts().some(item => Number(item.playerID) === playerID)) logoutDeviceAccount(playerID);
            notifyAccountError(`Аккаунт ${account.label ?? playerID} уже открыт как основной. Дополнительный вход закрыт.`);
            if (socket.readyState === WebSocket.OPEN) socket.close();
            return;
        }
        // После подтверждения сохраняем маршрут для будущих команд именно этого игрока.
        if (input.command === "auth" && input.success) {
            authenticated = true;
            socketsByPlayer.set(playerID, socket);
            connectingSecondary.delete(playerID);
            // Дополнительному аккаунту нужно войти в уже открытую комнату, чтобы получать относящиеся к нему решения.
            const activeRoom = JSON.parse(localStorage.getItem("activeRoom") || "null");
            if (activeRoom?.id) socket.send(JSON.stringify({ command: "requestQuestHand", data: { roomID: activeRoom.id } }));
            return;
        }
        // Если ключ больше не подходит, прекращаем попытки использовать его для этого игрока.
        if (input.command === "errAuth") {
            connectingSecondary.delete(playerID);
            notifyAccountError(`Не удалось восстановить сеанс игрока ${account.label ?? playerID}.`);
            return;
        }
        // Игровым событиям нужен подтверждённый владелец, особенно когда сообщение содержит личные карты.
        if (authenticated) client_AntwortFromServer(input, { playerID, primary: false });
    };
    // При закрытии дополнительного соединения удаляем ссылки на него, чтобы разрешить новый вход. Ничего не
    // возвращаем.
    socket.onclose = () => {
        // При запоздалом закрытии прошлого канала не стираем новое подключение.
        if (socketsByPlayer.get(playerID) === socket) socketsByPlayer.delete(playerID);
        connectingSecondary.delete(playerID);
    };
    socket.onerror = () => notifyAccountError(`Нет соединения для аккаунта ${account.label ?? playerID}.`);
}

// При добавлении игрока проверяет логин и пароль через новое соединение и после входа сохраняет аккаунт.
// Значение не возвращает.
export function addDeviceAccount(login, password) {
    // Пробный вход идёт по отдельному соединению. Ошибка пароля не должна прервать текущую партию.
    const socket = new WebSocket(SERVER_SOCKET);
    const context = { socket, login, playerID: null, token: null, authenticated: false, intentionalClose: false };
    // Когда соединение нового аккаунта открыто, посылаем логин и пароль на проверку. Ответ придёт отдельным
    // сообщением.
    socket.onopen = () => socket.send(JSON.stringify({ command: "loginOnServer", data: { login, password } }));
    // При сообщении сервера по очереди обрабатываем выдачу ключа, подтверждение входа или отказ. Результат передаём
    // через события страницы.
    socket.onmessage = event => {
        // Ключ от сервера нужно связать именно с попыткой входа, которая его запросила.
        const input = JSON.parse(event.data);
        if (input.command === "token") {
            context.token = input.token;
            context.playerID = Number(input.playerID) || null;
            // Если игрок уже есть в списке, не добавляем ещё один пункт для того же владельца.
            if (context.playerID && getDeviceAccounts().some(item => Number(item.playerID) === context.playerID)) {
                context.intentionalClose = true;
                socket.close();
                notifyAccountError("Этот аккаунт уже добавлен на устройство.");
                return;
            }
            socket.send(JSON.stringify({ command: "authoriseOnServer", data: { token: input.token, sessionRole: "secondary" } }));
            return;
        }
        // Сообщаем, почему этот аккаунт не может присоединиться в качестве дополнительного.
        if (input.command === "sessionConflict") {
            context.intentionalClose = true;
            socket.close();
            notifyAccountError("Этот аккаунт уже используется как основной на другом устройстве. Дополнительный вход отменён.");
            return;
        }
        // При отзыве различаем уже сохранённого участника и ещё не завершённую попытку входа.
        if (input.command === "sessionRevoked") {
            // revokedID — номер аккаунта, чей сеанс закрыт сервером.
            const revokedID = Number(input.playerID ?? context.playerID);
            const wasSavedAccount = getDeviceAccounts().some(item => Number(item.playerID) === revokedID);
            handleSessionRevoked(revokedID, socket, input.reason);
            // Для незавершённого входа достаточно убрать пробный канал и объяснить причину.
            if (!wasSavedAccount) {
                notifyAccountError("Вход как дополнительный аккаунт закрыт: игрок уже вошёл как основной на другом устройстве.");
            }
            if (socket.readyState === WebSocket.OPEN) socket.close();
            return;
        }
        // Номер подтверждённого игрока может быть уже занят. Проверяем ещё раз после ожидания ответа.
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
            // Только подтверждённый аккаунт становится доступен для переключения и получения личных предложений.
            const accounts = saveDeviceAccounts([...getDeviceAccounts(), {
                playerID: id, label: login, token: context.token, primary: false
            }]);
            window.dispatchEvent(new CustomEvent("device-account-added", { detail: accounts.find(item => item.playerID === id) }));
            return;
        }
        // Отказ при входе относится к форме дополнительного игрока. Основная учётная запись остаётся активной.
        if (input.command === "errLogin" || input.command === "errAuth") {
            context.intentionalClose = true;
            socket.close();
            notifyAccountError(input.text || "Не удалось войти в этот аккаунт.");
            return;
        }
        // После входа у этого канала собственный получатель событий игры.
        if (context.authenticated) client_AntwortFromServer(input, { playerID: context.playerID, primary: false });
    };
    // При закрытии соединения убираем его из списка аккаунтов в сети и сбрасываем отметку подключения. Ничего не
    // возвращаем.
    socket.onclose = () => {
        // Освобождаем отметку подключения, чтобы можно было заново добавить игрока после обрыва.
        if (context.playerID && socketsByPlayer.get(context.playerID) === socket) socketsByPlayer.delete(context.playerID);
        if (context.playerID) connectingSecondary.delete(context.playerID);
    };
    socket.onerror = () => notifyAccountError("Не удалось подключиться к серверу.");
}

// При переходе к списку комнат просит лобби основного игрока. Если номер неизвестен, возвращает результат
// обычной отправки.
export function requestPrimaryLobby() {
    // Список комнат показываем для основного аккаунта. Пока его номер неизвестен, используем начальное
    // подключение.
    const primaryID = getPrimaryDeviceAccountID();
    if (!primaryID) return sendtoServer("requestLobby");
    sendtoServer("requestLobby", {}, primaryID);
}

// Для команды игры выбирает соединение нужного аккаунта и отправляет данные в формате JSON. Возвращает false без
// открытого соединения, иначе true.
export function sendtoServer(command, data = {}, targetPlayerID = null) {
    // Сначала учитываем явно заданный аккаунт, затем игрока из команды, затем основной аккаунт устройства.
    const playerID = Number(targetPlayerID ?? data.playerID ?? data.actorID ?? getPrimaryDeviceAccountID());
    // Выбор соединения определяет, кого сервер посчитает автором команды.
    const primaryID = Number(getPrimaryDeviceAccountID());
    // Ищем соединение конкретного игрока. Основное соединение можно использовать только для самого основного
    // аккаунта.
    const socket = socketsByPlayer.get(playerID) ?? (playerID === primaryID ? primarySocket : null);
    // Возвращаем признак неудачи, чтобы окно не закрывалось и не считало действие принятым без связи.
    if (!socket || socket.readyState !== WebSocket.OPEN) {
        console.warn("Socket not connected for player", playerID);
        return false;
    }
    // Передаём имя команды и данные одной строкой. Подтверждение выполнения от сервера придёт отдельно.
    socket.send(JSON.stringify({ command, data }));
    // Сообщение передано соединению. Окончательный результат действия придёт отдельно.
    return true;
}

// Для отдельного аккаунта дополняет команду номером игрока и возвращает признак отправки.
export function sendtoAccount(playerID, command, data = {}) {
    // Явно указываем нужный аккаунт, когда на одном устройстве могут отвечать несколько человек.
    return sendtoServer(command, { ...data, playerID: Number(playerID) }, playerID);
}

// После подключения пытается войти по сохранённому ключу или показывает форму входа. Значение не возвращает.
export function authoriseOnServer() {
    // При первом посещении без ключа потребуется форма входа.
    if (!playerToken) {
        createLoginScreen();
        return;
    }
    // Отправить ключ можно только через уже открытое соединение.
    if (primarySocket?.readyState === WebSocket.OPEN) {
        // Превращаем ключ и отметку основного сеанса в строку JSON и отправляем команду входа.
        primarySocket.send(JSON.stringify({ command: "authoriseOnServer", data: { token: playerToken, sessionRole: "primary" } }));
    }
}

// По просьбе выйти из аккаунта освобождает его соединение и обновляет оставшиеся входы. Отдельного значения не
// возвращает.
export function logoutDeviceAccount(playerID) {
    // Убираем конкретный аккаунт. Повторный выход не должен нарушить список оставшихся игроков.
    const id = Number(playerID);
    // accounts — список аккаунтов на устройстве.
    const accounts = getDeviceAccounts();
    const account = accounts.find(item => Number(item.playerID) === id);
    if (!account) return;
    // Дополнительный канал можно закрыть сразу. Для основного сначала нужно определить преемника.
    const socket = socketsByPlayer.get(id);
    if (socket && socket !== primarySocket) socket.close();
    socketsByPlayer.delete(id);
    // Если игрок остался один, его выход завершит все сеансы. Иначе основным станет первый оставшийся.
    let remaining = accounts.filter(item => Number(item.playerID) !== id);
    // Когда выходит основной игрок, нужно решить, какой аккаунт будет основным теперь.
    if (account.primary) {
        // Если других аккаунтов нет, выполняем полный выход и завершаем работу.
        if (!remaining.length) return logoutAllDeviceAccounts();
        // В promoted берём первый оставшийся аккаунт. Теперь вход на этом устройстве будет начинаться с него.
        const promoted = remaining[0];
        // Сохраняем ключ нового основного игрока до переподключения.
        remaining = remaining.map((item, index) => ({ ...item, primary: index === 0 }));
        // С этого момента для входа в памяти используем ключ нового основного игрока.
        playerToken = promoted.token;
        // Сохраняем тот же ключ в браузере для следующего открытия игры.
        localStorage.setItem("playerToken", promoted.token);
        // Сбрасываем прежний номер. Его заменит подтверждённый сервером номер нового основного игрока.
        primaryPlayerID = null;
        // Отключаем старые обработчики закрытия, чтобы они не запустили восстановление прежних ролей.
        if (primarySocket) { primarySocket.onclose = null; primarySocket.close(); primarySocket = null; }
        // В каждой паре connectedID — номер уже подключённого игрока, connectedSocket — его соединение. Эти входы нужно
        // открыть заново с новыми ролями.
        for (const [connectedID, connectedSocket] of socketsByPlayer) {
            // Отменяем реакцию на запланированное закрытие соединения.
            connectedSocket.onclose = null;
            // Закрываем это соединение перед переходом к новому основному игроку.
            connectedSocket.close();
            // Убираем закрытое соединение из таблицы по номеру игрока.
            socketsByPlayer.delete(connectedID);
        }
        // Запоминаем нового активного игрока, чтобы после подключения показать именно его данные.
        localStorage.setItem("activePlayer", JSON.stringify(promoted.playerID));
        // Восстанавливаем подключения уже с новым основным владельцем.
        saveDeviceAccounts(remaining);
        // Заново подключаемся с ключом нового основного игрока.
        connectToServer();
        return;
    }
    saveDeviceAccounts(remaining);
    // После выхода из выбранного аккаунта возвращаем управление оставшемуся, чтобы кнопки не отправляли команды
    // от ушедшего.
    if (Number(JSON.parse(localStorage.getItem("activePlayer") || "null")) === id) {
        // В primary ищем первый оставшийся аккаунт с отметкой основного входа. Если такого нет, используем первый в
        // списке.
        const primary = remaining.find(item => item.primary) ?? remaining[0];
        localStorage.setItem("activePlayer", JSON.stringify(primary.playerID));
        window.dispatchEvent(new CustomEvent("device-active-account-changed", { detail: primary }));
    }
}

// При полном выходе закрывает соединения, очищает сохранённые данные входа и возвращает экран авторизации.
export function logoutAllDeviceAccounts() {
    // При полном выходе прекращаем и сами подключения, и автоматические попытки восстановления.
    if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
    // Закрываем основное и все дополнительные соединения. Set убирает повторы, если одно соединение встречается
    // дважды.
    for (const socket of new Set([primarySocket, ...socketsByPlayer.values()])) {
        // Перед закрытием отключаем обработчик разрыва связи. Иначе после намеренного выхода браузер мог бы попытаться
        // войти снова.
        if (socket) { socket.onclose = null; socket.close(); }
    }
    primarySocket = null;
    primaryPlayerID = null;
    socketsByPlayer.clear();
    // Убираем ключ, выбранного игрока и последнюю комнату. Следующий посетитель устройства начнёт с формы входа.
    localStorage.removeItem("playerToken");
    localStorage.removeItem("activePlayer");
    localStorage.removeItem("activeRoom");
    localStorage.removeItem(DEVICE_ACCOUNTS_KEY);
    playerToken = null;
    // Меню и поле должны сразу узнать, что действующих учётных записей больше нет.
    window.dispatchEvent(new CustomEvent("device-accounts-updated", { detail: [] }));
    window.dispatchEvent(new CustomEvent("device-accounts-logged-out"));
    createLoginScreen();
}

// Для проверки связи возвращает признак открытого основного соединения либо пустое значение при его отсутствии.
export function isConnected() { return primarySocket && primarySocket.readyState === WebSocket.OPEN; }

// Открытый канал позволяет отправлять сообщения. Восстановление сети даёт повод попробовать соединиться
// заново.
window.addEventListener("online", connectToServer);

