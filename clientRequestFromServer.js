// Входящие сообщения. Начните с client_AntwortFromServer. Она читает имя команды и выбирает, какую часть игры
// обновить.
//import { CR_authoriseMe, CR_loginClient, CR_newClientRegistration } from "./gameLogic/serverLoginRequest.js";
// После ответа сервера может измениться и локальная позиция, и видимое окно. Эти обработчики связывают их с
// сообщениями сети.
import {    updateToken, authoriseOnServer, sendtoServer, registerPrimaryAccount,
            requestPrimaryLobby, getPrimaryDeviceAccountID } from "./clientNetwork.js";
import {    createLoginScreen, createLobbyScreen, renderLobbyRooms } from "./ui/clientLoginScreen.js";
import { updateDeviceTopBar } from "./ui/clientShell.js";
import {    createGameScreen, createMap,
            animation_moveBoss, animation_moveGeneral, animation_moveBandits,
            showBattleWindow, closeBattleWindow, showQuestCompletionPrompt, updateBossPanel, updateGameStatusText,
            showPrisonNotice, showDoubleAttackGloryResult, showGloryAwardNotice, drawRoomState } from "./ui/clientGameScreen.js";
import {    updateRoomState, applyRoomDelta, applyInitialSetupDelta,
            gotNextPhase,
            updateMoney,
            updateHire,
            handleBattleUpdate,
            upd_moveBoss, upd_moveGeneral, upd_moveBandits, applyPoliceUpdate,
            maybeClaimGameVictory, handleGameVictoryClaimResult, applyWageLossUpdate } from "./clientGameLogic.js";
import { handleDoubleAttackEvent } from "./clientGameLogic.js";
import { beginPrisonReleaseChoice } from "./clientGameLogic.js";
import { updateRoomPhaseUndo } from "./ui/clientShell.js";
import { renderQuestCards } from "./ui/clientGameScreen.js";
import { activeGameState, activeTerritoriesState } from "./clientGameLogic.js";


// В одной комнате устройство может получать событие через несколько аккаунтов. На карте применяем его только
// один раз.
const handledRoomUpdates = new Set();
// У каждого подключённого игрока своя рука. Смена аккаунта не должна раскрывать чужие квесты.
const questHands = new Map();
// Различаем уже отправленную заявку, показанный вопрос и отказ. От этого зависит, стоит ли ещё раз спрашивать
// игрока.
const submittedQuestClaims = new Set();
// promptedQuestCompletions — уже показанные предложения зачесть квест.
const promptedQuestCompletions = new Set();
// declinedQuestCompletions — квесты, от которых игрок отказался.
const declinedQuestCompletions = new Set();
// Пока сервер проверяет ход, храним оставшиеся варианты отдельно. Не показываем второе окно поверх первого.
const pendingQuestTurns = new Set();
const pendingQuestPromptChoices = new Map();
// Несколько подходящих заданий могут появиться одновременно. Выдаём вопросы по очереди.
const questPromptQueue = [];
let questPromptActive = false;
// questPromptTimer — таймер показа следующего предложения.
let questPromptTimer = null;

// Когда приходят игровые факты, сверяет каждое условие карты с ними и возвращает true только при полном
// совпадении.
function questConditionMatches(condition, facts) {
    // Карта может содержать несколько требований. Сравниваем каждое с одноимённым фактом об игроке.
    for (const [key, expected] of Object.entries(condition ?? {})) {
        // actual — фактическое значение для сравнения.
        const actual = facts[key];
        // Для признаков вроде победы достаточно совпадения ответа «да» или «нет».
        if (key === "success" || typeof expected === "boolean") {
            if (Boolean(actual) !== Boolean(expected)) return false;
            continue;
        }
        // Название стороны или тип цели должны совпасть с текстом задания.
        if (typeof expected === "string" && !/^\s*(<=|>=|<|>|=)?\s*-?\d+\s*$/.test(expected)) {
            if (actual !== expected) return false;
            continue;
        }
        // Обычное число означает точное равенство. У записи со знаком сравнения нужно проверить границу.
        let comparator;
        if (typeof expected === "number") comparator = value => value === expected;
        else {
            // Отделяем знак от значения, например в «>=3». Непонятное условие не должно вызвать предложение награды.
            const match = String(expected).match(/^\s*(<=|>=|<|>|=)?\s*(-?\d+)\s*$/);
            if (!match) return false;
            const operator = match[1] || "=", target = Number(match[2]);
            comparator = value => ({ "<": value < target, ">": value > target, "<=": value <= target,
                ">=": value >= target, "=": value === target })[operator];
        }
        // Отсутствие числового факта не означает выполненного задания.
        const numericActual = Number(actual);
        if (!Number.isFinite(numericActual) || !comparator(numericActual)) return false;
    }
    // Только совпадение всех условий одной карты открывает предложение о зачёте.
    return true;
}

// Для объединения заявок возвращает строку, различающую комнату, колоду, игрока и его конкретный ход.
function questTurnKey(roomID, playerID, turnSerial, deckId = "") {
    // На общем устройстве у двух игроков может идти одинаковый по номеру ход. Различаем и игрока, и комнату.
    return String(roomID) + ":" + String(deckId) + ":" + String(playerID) + ":" + String(turnSerial);
}

// Для защиты от повторного вопроса возвращает ключ хода с добавленным номером экземпляра карты.
function questPromptKey(roomID, playerID, turnSerial, instanceId, deckId = "") {
    // Две одинаковые карты в руке остаются самостоятельными заданиями со своими номерами.
    return questTurnKey(roomID, playerID, turnSerial, deckId) + ":" + String(instanceId);
}

// После подтверждения квестов отправляет выбранные карты на проверку. Возвращает признак успешной подачи заявки.
function submitQuestClaim(playerID, candidates, turnSerial = null, deckId = null) {
    // Соединяем выбранные экземпляры с событиями, которые их подтверждают. Повторный щелчок не создаёт вторую
    // заявку.
    const claims = candidates.map(candidate => ({ instanceId: candidate.card.instanceId, eventId: candidate.eventId ?? null }));
    const key = String(playerID) + ":" + claims.map(claim => claim.instanceId).join(",") + ":" + String(turnSerial ?? "");
    if (submittedQuestClaims.has(key)) return false;
    submittedQuestClaims.add(key);
    // Если комната закрыта или соединение прервалось, освобождаем заявку для новой попытки.
    const room = JSON.parse(localStorage.getItem("activeRoom") || "null");
    if (!room || !sendtoServer("claimQuest", { roomID: room.id, claims, turnSerial, deckId }, Number(playerID))) {
        submittedQuestClaims.delete(key);
        return false;
    }
    // Сообщение ушло на проверку. Очки появятся после решения сервера.
    return true;
}

// После решения по ходу убирает из очереди лишние вопросы по нему. Значение не возвращает.
function removeQueuedQuestPrompts(turnKey) {
    // Обходим с конца, чтобы после удаления вопроса не пропустить соседний за тот же ход.
    for (let index = questPromptQueue.length - 1; index >= 0; index--) {
        if (questPromptQueue[index].turnKey === turnKey) questPromptQueue.splice(index, 1);
    }
}

// Когда предыдущее окно закрыто, берёт следующий вопрос из очереди и предлагает подтвердить подходящие квесты.
// Значение не возвращает.
function showNextQuestPrompt() {
    // Пока игрок читает один вопрос, следующий ждёт своей очереди.
    if (questPromptActive) return;
    while (questPromptQueue.length) {
        // Если за этот ход уже проверяется заявка, сохраняем вопрос до ответа.
        const candidate = questPromptQueue.shift();
        if (pendingQuestTurns.has(candidate.turnKey)) {
            questPromptQueue.unshift(candidate);
            return;
        }
        // После смены стола вопросы предыдущей комнаты больше не относятся к открытому полю.
        const activeRoomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
        if (activeRoomID !== candidate.roomID) continue;
        // Подходящие карты одного игрока за один ход можно предложить в одном окне с флажками.
        const choices = [candidate];
        for (let index = 0; index < questPromptQueue.length;) {
            if (questPromptQueue[index].turnKey === candidate.turnKey) choices.push(...questPromptQueue.splice(index, 1));
            else index += 1;
        }
        questPromptActive = true;
        // Открываем выбор квестов. При согласии обработчик получает отмеченные карты и отправляет их на проверку. Ответ
        // придёт от сервера.
        showQuestCompletionPrompt(choices, selected => {
            // При пустом выборе ничего не отправляем. Остальные варианты сохраняем до ответа на отмеченные карты.
            if (!selected?.length) return;
            pendingQuestTurns.add(candidate.turnKey);
            const selectedKeys = new Set(selected.map(choice => choice.promptKey));
            // remainingChoices — варианты размещения освобождённых бойцов.
            const remainingChoices = choices.filter(choice => !selectedKeys.has(choice.promptKey));
            if (remainingChoices.length) pendingQuestPromptChoices.set(candidate.turnKey, remainingChoices);
            // Выбранные экземпляры уже отправляются. Их повторный показ не нужен.
            for (let index = questPromptQueue.length - 1; index >= 0; index--) {
                if (selectedKeys.has(questPromptQueue[index].promptKey)) questPromptQueue.splice(index, 1);
            }
            // Если связь подвела, снимаем ожидание и разрешаем заново предъявить те же карты.
            if (!submitQuestClaim(candidate.playerID, selected, candidate.turnSerial, candidate.deckId)) {
                pendingQuestTurns.delete(candidate.turnKey);
                pendingQuestPromptChoices.delete(candidate.turnKey);
                for (const choice of selected) promptedQuestCompletions.delete(choice.promptKey);
                // Сообщаем, почему очки не появились, и возвращаем несостоявшийся выбор в очередь.
                const status = document.getElementById("questPanelStatus");
                if (status) status.textContent = "Не удалось отправить выполнение квеста. Попробуйте ещё раз.";
                questPromptQueue.unshift(...selected, ...remainingChoices);
                questPromptActive = false;
                scheduleNextQuestPrompt();
                return;
            }
            questPromptActive = false;
            // Wait for the server response before prompting for more cards in this turn.
        // При отказе запоминаем пропущенные предложения и переходим к следующему вопросу. Значение не возвращаем.
        }, () => {
            // Запоминаем отказ, чтобы очередное обновление карты не открыло тот же вопрос снова.
            for (const choice of choices) declinedQuestCompletions.add(choice.promptKey);
            questPromptActive = false;
            scheduleNextQuestPrompt();
        // Показываем имя игрока, для которого сейчас выбирают квесты.
        }, candidate.playerLabel);
        return;
    }
}

// После поступления новых квестов планирует показ вопроса, чтобы собрать близкие события вместе. Значение не
// возвращает.
function scheduleNextQuestPrompt() {
    // Достаточно одного запланированного показа, даже когда подряд пришло несколько событий.
    if (questPromptActive || questPromptTimer !== null) return;
    questPromptTimer = setTimeout(() => {
        questPromptTimer = null;
        showNextQuestPrompt();
    // Нулевая задержка откладывает показ до завершения текущей работы браузера.
    }, 0);
}

// При совпадении условия ставит карту в очередь на подтверждение, исключая повторы. Значение не возвращает.
function offerQuestCompletion(playerID, card, eventId, turnSerial, roomID, deckId) {
    // У события должен быть известный личный ход, иначе сервер не сможет сопоставить его с заявкой.
    const serial = Number(turnSerial);
    if (!Number.isInteger(serial) || serial < 1) return;
    // Учитываем комнату, раздачу, владельца и экземпляр. У одноимённых карт могут быть разные ответы.
    const turnKey = questTurnKey(roomID, playerID, serial, deckId);
    // promptKey — ключ вопроса по этой карте и ходу.
    const promptKey = questPromptKey(roomID, playerID, serial, card.instanceId, deckId);
    // Пропускаем уже показанное или отклонённое предложение.
    if (declinedQuestCompletions.has(promptKey) || promptedQuestCompletions.has(promptKey)) return;
    promptedQuestCompletions.add(promptKey);
    // На общем экране подписываем, кому принадлежит возможность получить славу.
    const playerName = activeGameState?.playersState?.find(player => Number(player.id) === Number(playerID))?.name;
    questPromptQueue.push({ roomID: Number(roomID), playerID: Number(playerID), turnSerial: serial,
        turnKey, promptKey, card, eventId, deckId,
        // В playerLabel помещаем имя участника или, если оно неизвестно, его номер.
        playerLabel: playerName ? "Игрок: " + playerName : "Игрок " + playerID });
    scheduleNextQuestPrompt();
}

// После обновления карты считает силы и владения выбранного игрока и предлагает квесты на состояние. Значение не
// возвращает.
function stateClaims() {
    // Для сравнения с текущим положением нужны и карта комнаты, и выбранный на устройстве аккаунт.
    if (!activeGameState) return;
    const roomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
    const selectedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null") ?? activeGameState.gameState?.activePlayer);
    // Не предъявляем задания другого игрока или предыдущего стола.
    for (const [playerID, entry] of questHands) {
        if (Number(entry.roomID) !== roomID || Number(playerID) !== selectedPlayerID) continue;
        const cards = entry.cards;
        // Считаем только владения и отряды владельца проверяемой руки.
        const player = activeGameState.playersState?.find(item => Number(item.id) === Number(playerID));
        if (!player) continue;
        // owned — владения рассматриваемого игрока.
        const owned = (activeGameState.territoriesState ?? []).filter(item => Number(item.owner) === Number(playerID));
        // Чтобы увидеть целый район, считаем все его участки и отдельно принадлежащие игроку.
        const regions = new Map();
        for (const territory of (activeGameState.territoriesState ?? []).filter(item => Number(item.id) > 0)) {
            const region = Number(territory.region);
            const count = regions.get(region) ?? { total: 0, mine: 0 };
            count.total += 1;
            if (Number(territory.owner) === Number(playerID)) count.mine += 1;
            regions.set(region, count);
        }
        // Собираем условия по нынешней армии и владениям. Для такого задания отдельное событие боя не требуется.
        const facts = { bandits: owned.reduce((sum, item) => sum + (Number(item.bandits) || 0), 0)
            + (Array.isArray(player.prisoners) ? player.prisoners : []).reduce((sum, item) => sum + (Number(item.bandits) || 0), 0),
            districts: new Set(owned.map(item => Number(item.region)).filter(Number.isFinite)).size,
            monopoly: [...regions.values()].some(item => item.total > 0 && item.mine === item.total) };
        // Проверяем здесь только карты, зависящие от положения на поле.
        for (const card of cards) if (card.definition?.phase === "state" && questConditionMatches(card.definition.condition, facts)) {
            offerQuestCompletion(playerID, card, null, entry.turnSerial, roomID, entry.deckId);
        }
    }
}

// При смене аккаунта заменяем видимые задания, даже если сама партия осталась прежней.
window.addEventListener("device-active-account-changed", renderCurrentLocalHand);

// После получения события проверяет его комнату, владельца и условия личных квестов. Значение не возвращает.
function checkQuestEvidence(message, accountID) {
    // У события должен совпасть владелец с аккаунтом, который получил личное сообщение.
    const playerID = Number(accountID ?? message.event?.playerID);
    const roomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
    if (playerID !== Number(message.event?.playerID) || roomID !== Number(message.roomID)) return;
    // Сопоставляем событие с каждой картой руки, поскольку один бой может выполнить несколько заданий.
    for (const card of questHands.get(playerID)?.cards ?? []) if (card.definition?.phase === message.event.phase
        && questConditionMatches(card.definition.condition, message.event)) {
        offerQuestCompletion(playerID, card, message.event.eventId, message.event.turnSerial, roomID, message.event.deckId);
    }
}

// При смене аккаунта показывает только карты выбранного игрока из текущей комнаты. Значение не возвращает.
function renderCurrentLocalHand() {
    // При переключении комнаты или игрока показываем только относящуюся к ним руку.
    const playerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null") ?? activeGameState?.gameState?.activePlayer);
    const roomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
    const entry = questHands.get(playerID);
    renderQuestCards(Number(entry?.roomID) === roomID ? entry.cards : []);
}

// При получении сообщения выбирает обработчик по команде сервера и возвращает результат соответствующей
// ветки.
export async function client_AntwortFromServer(input, context = {}) {
    // По журналу можно сопоставить входящее сообщение с изменением на экране.
    console.log("[ IN  ]:", input);
    // Вид события определяет, какая часть приложения должна на него отреагировать.
    switch (input.command) {
        // Обычное сообщение не меняет положение на карте.
        case "message":     {return     gotMessage(input);}
        // Ключ позволит устройству восстановить вход без повторного ввода пароля.
        case "token":       {return     gotToken(input);}
        // При недействительном ключе нужно вернуться к входу.
        case "errAuth":   {return     gotErrorAuth(input);}
        // После подтверждения личности можно открыть комнаты этого игрока.
        case "auth":        {return     gotAuthorisation(input, context);}
        // Ошибка пароля остаётся на экране входа.
        case "errLogin":  {return     gotErrorLogin(input);}
        // Подтверждение регистрации адресовано форме, где создавали аккаунт.
        case "registrationSuccess": {
            window.dispatchEvent(new CustomEvent("auth-message", { detail: { text: input.text, error: false } }));
            return;
        }
        // Оставляем форму доступной, чтобы исправить данные и повторить регистрацию.
        case "errRegistration": {
            window.dispatchEvent(new CustomEvent("auth-message", { detail: { text: input.text, error: true } }));
            return;
        }

        // Не открываем поле, если вход в комнату отклонён.
        case "errRoomConnection":  {return     gotErrorRoomConnection(input);}
        // В комнату можно перейти после подтверждения участия.
        case "RoomConnection":  {return     gotRoomConnection(input, context);}
        // Список столов нужен стартовому экрану основного аккаунта.
        case "lobby":       {return     gotLobby(input, context);}
        // Результаты поиска обновляют только окно подбора комнаты.
        case "roomSearchResults": {
            window.dispatchEvent(new CustomEvent("room-search-results", { detail: input }));
            return;
        }
        // Выбор карты в настройках зависит от списка, доступного на этом сервере.
        case "availableMaps": {
            window.dispatchEvent(new CustomEvent("available-maps", { detail: input }));
            return;
        }
        // Причину отказа показываем там, откуда пытались изменить комнату.
        case "roomActionError": {
            window.dispatchEvent(new CustomEvent("room-action-error", { detail: input }));
            return;
        }
        // На общем устройстве приглашение должно дойти до адресата, даже если сейчас выбран другой аккаунт.
        case "roomInvitation": window.dispatchEvent(new CustomEvent("room-invitation", {
            // Передаём в detail все полученные поля. Номер адресата сначала ищем в данных соединения, затем в сообщении.
            detail: { ...input, playerID: Number(context.playerID ?? input.playerID) }
        })); return;
        // Отправитель получает подтверждение отправки. Решение о вступлении остаётся за приглашённым.
        case "roomInviteSent": window.dispatchEvent(new CustomEvent("room-invite-sent", { detail: input })); return;
        // Полный ответ нужен для восстановления всей позиции при входе.
        case "roomState":   {return     gotRoomState(input.data);}
        // Передаём администратору результат ручной замены квеста.
        case "adminQuestResult":
            window.dispatchEvent(new CustomEvent("admin-quest-result", { detail: input }));
            return;
        // Настройки другой комнаты не должны сбить открытую карту.
        case "roomSettingsUpdated": {
            const currentRoom = JSON.parse(localStorage.getItem("activeRoom") || "null");
            if (currentRoom && Number(currentRoom.id) === Number(input.room?.id)) {
                // Обновляем сохранённый стол и его меню. При простой смене состава повторная загрузка карты не нужна.
                localStorage.setItem("activeRoom", JSON.stringify({ ...currentRoom, ...input.room }));
                window.dispatchEvent(new CustomEvent("room-settings-updated", { detail: input }));
                if (!input.membersChanged) sendtoServer("requestMapData", { mapName: input.room.map });
            }
            return;
        }
        // Определяем владельца пришедшей руки по подключению. На устройстве могут быть другие игроки.
        case "questHand": {
            const playerID = Number(context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null"));
            // По номеру игрока запоминаем его комнату и личные карты. У разных аккаунтов на устройстве свои наборы.
            questHands.set(playerID, { roomID: Number(input.roomID), cards: input.cards ?? [],
                // Номер хода и раздачи нужен, чтобы позже предъявить карту за правильное событие.
                turnSerial: Number(input.turnSerial) || 0, deckId: input.deckId ?? null });
            // При получении чужой руки не меняем открытую панель. Первые задания проверяем лишь после подготовки.
            if (playerID === Number(JSON.parse(localStorage.getItem("activePlayer") || "null"))) renderCurrentLocalHand();
            if (!activeGameState?.gameState?.setup) stateClaims();
            return;
        }
        // По личному событию ищем выполненные карты без раскрытия руки остальным.
        case "questEvidence": return checkQuestEvidence(input, context.playerID);
        // Ответ о награде связываем с комнатой и подавшим заявку аккаунтом.
        case "questResult": {
            const playerID = Number(context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const roomID = Number(input.roomID);
            // После зачёта или устаревшей раздачи заменяем местные карты актуальными из ответа.
            if ((input.ok || input.reason === "staleDeck")
                && Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id) === roomID) {
                const currentTurnSerial = Number(input.currentTurnSerial ?? questHands.get(playerID)?.turnSerial) || 0;
                // Обновляем карты игрока по ответу сервера. Если список не передан, оставляем его прежние карты.
                questHands.set(playerID, { roomID, cards: input.cards ?? questHands.get(playerID)?.cards ?? [], turnSerial: currentTurnSerial,
                    deckId: input.deckId ?? input.requestDeckId ?? questHands.get(playerID)?.deckId ?? null });
            }
            // Снимаем отметку отправки, чтобы следующие заявки игрока могли пройти.
            for (const key of submittedQuestClaims) if (key.startsWith(String(playerID) + ":")) submittedQuestClaims.delete(key);
            // Находим именно тот ход, по которому пришло решение, даже если сейчас уже начался новый.
            if (input.turnSerial !== undefined) {
                // deckId — номер этой раздачи, чтобы не смешать квесты разных партий.
                const deckId = input.requestDeckId ?? input.deckId ?? questHands.get(playerID)?.deckId;
                // turnKey — ключ игрока и хода для объединения квестов.
                const turnKey = questTurnKey(roomID, playerID, input.turnSerial, deckId);
                // Если остались другие варианты, после успеха их можно предложить отдельным вопросом.
                pendingQuestTurns.delete(turnKey);
                const remainingChoices = pendingQuestPromptChoices.get(turnKey) ?? [];
                pendingQuestPromptChoices.delete(turnKey);
                if (input.ok && remainingChoices.length) questPromptQueue.push(...remainingChoices);
                // Закрытые экземпляры больше не должны числиться ожидающими ответа.
                for (const instanceId of input.instanceIds ?? [input.instanceId]) {
                    if (instanceId) promptedQuestCompletions.delete(questPromptKey(roomID, playerID, input.turnSerial, instanceId, deckId));
                }
                // При отказе удаляем устаревшие вопросы за этот ход. Иначе тот же отказ мог бы повторяться по кругу.
                if (!input.ok) {
                    for (let index = questPromptQueue.length - 1; index >= 0; index--) {
                        if (questPromptQueue[index].turnKey === turnKey) questPromptQueue.splice(index, 1);
                    }
                }
            }
            // Обновляем руку до следующего предложения. Новая награда могла довести игрока до победы.
            renderCurrentLocalHand();
            maybeClaimGameVictory();
            // Показываем, сколько карт принято или почему очки не выданы.
            const status = document.getElementById("questPanelStatus");
            if (status) status.textContent = input.ok
                ? `Засчитано квестов: ${(input.awards ?? []).length || 1} · +${(input.awards ?? []).reduce((sum, item) => sum + (Number(item.award?.amount) || 0), Number(input.award?.amount) || 0)} очков славы.`
                : (input.text ?? "Квест пока не засчитан.");
            // Следующий вопрос можно показать после закрытия предыдущего.
            scheduleNextQuestPrompt();
            return;
        }
        // Сервер мог отклонить предварительный итог, например пока союзники делят очки.
        case "gameVictoryClaimResult": {
            handleGameVictoryClaimResult(input);
            return;
        }
        // Сначала применяем последствия освобождения, затем разрешаем выбирать место на обновлённой карте.
        case "policeReleaseChoice": {
            applyPoliceUpdate(input);
            beginPrisonReleaseChoice(input.choices);
            // Боссу нужна своя территория, генералу может понадобиться соседняя. Подсказка зависит от фигуры.
            alert(input.choices?.[0]?.kind === "boss"
                ? "Босс освобождён. Выберите свою территорию, куда он и его бандиты вернутся."
                : "Генерал освобождён. Выберите соседнюю территорию босса для возвращения.");
            return;
        }
        // После получения схемы можно разместить на ней текущие войска.
        case "mapData":     {return     gotMapData(input);}
       

        // Общее событие комнаты может касаться любой фазы и прийти на несколько соединений.
        case "roomUPD": {return     gotRoomUPD(input.data);}
        // При отказе в боевом действии игроку нужна причина, прежде чем повторять выбор.
        case "battleError": { alert(input.text || "Ошибка обработки боя."); return; }
        // Объясняем, почему заказанное подкрепление не появилось.
        case "hireError": { alert(input.text || "Недостаточно денег для выбранного найма."); return; }
        // Переговоры о совместной атаке направлены участнику конкретного предложения.
        case "doubleAttack": { handleDoubleAttackEvent(input, context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null")); return; }
        
        // Неизвестное событие записываем для проверки совместимости клиента с сервером.
        default:
            console.log("Server unknown event:", input);
    }

}

// При обычном сообщении сервера выводит его в консоль браузера. После завершения не передаёт вызывающему коду
// отдельного результата.
export async function gotMessage(data) { console.log("serverMessage:", data); }



// После проверки пароля запоминает выданный ключ и запускает вход по нему. После завершения не передаёт
// вызывающему коду отдельного результата.
export async function gotToken(data) {
    /* Server:
                sendToSocket(socket, { command: "token", token: player.token });
    */
    // Сохраняем ключ для восстановления сеанса. Доступ к комнатам появится после его подтверждения.
    updateToken(data.token);
    authoriseOnServer();
}


// При ошибке логина сообщает форме причину отказа. После завершения не передаёт вызывающему коду отдельного
// результата.
export async function gotErrorLogin(data) {
    /* Server:
                sendToSocket(socket, { command: "errorLogin", type: "login" });     
    */
    // Данные входа не подошли. Возвращаем игроку возможность исправить форму.
    window.dispatchEvent(new CustomEvent("device-account-error", { detail: data.text || "Неверный логин или пароль." }));
}


// Когда сервер отклонил ключ входа, заново открывает форму авторизации. После завершения не передаёт
// вызывающему коду отдельного результата.
export async function gotErrorAuth(data) {
    /* Server:
                sendToSocket(socket, { command: "errorAuth", text: "Authorisation failed" });
    */
    // Сервер больше не принимает сохранённый ключ. Использовать его для новых запросов нельзя.
    createLoginScreen();
}


// После подтверждения основного аккаунта восстанавливает открытую комнату либо запрашивает лобби. После
// завершения не передаёт вызывающему коду отдельного результата.
export async function gotAuthorisation(data, context = {}) {
    /* Server:
                sendToSocket(socket, { command: "auth", success: true });
    */
    /*
    1- check if have aktive room
    1.1 if yes, connect to room
    1.2 if no, ask for room selection
    */
   // После входа связываем личные данные с аккаунтом устройства.
   registerPrimaryAccount(data.playerID);
   updateDeviceTopBar(data.playerID);
   // При наличии незакрытой комнаты пытаемся восстановить её. В остальных случаях нужен список доступных столов.
   let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
   if (activeRoom) {
        // Connect to the active room
        askConnectToRoom(activeRoom.id, data.playerID);
   } else {
        // Ask for room selection
        requestPrimaryLobby();
   }
}

// При выборе комнаты или восстановлении входа просит сервер подключить к ней игрока. После завершения не
// передаёт вызывающему коду отдельного результата.
export async function askConnectToRoom(RoomID, playerID = null) {
    // Просим подтвердить членство, прежде чем переходить к полю.
    sendtoServer("connectRoom", { roomID: RoomID, playerID }, playerID);
}


// После подключения запоминает комнату и запускает загрузку данных для игры. После завершения не передаёт
// вызывающему коду отдельного результата.
export async function gotRoomConnection(data, context = {}) {
    /* Server:
        sendToPlayer(playerID, { command: "RoomConnection", roomID: roomID });
    */ 
    //console.log("gotRoomConnection:", data);
    // Ответ дополнительного аккаунта не должен заменить основную комнату или выбрать чужой профиль.
    const accountID = Number(context.playerID ?? data.playerID ?? getPrimaryDeviceAccountID());
    if (context.primary === false) {
        if (!accountID || Number(data.playerID) !== accountID) return;
        // A secondary account only opens a room when that account explicitly joined it.
        localStorage.setItem("activePlayer", JSON.stringify(accountID));
    // Для основного входа сверяем номер с владельцем устройства перед обновлением сохранённого выбора.
    } else {
        // primaryID — номер основного аккаунта устройства.
        const primaryID = getPrimaryDeviceAccountID();
        if (primaryID && accountID !== primaryID) return;
        if (primaryID) localStorage.setItem("activePlayer", JSON.stringify(primaryID));
    }
    localStorage.setItem("activeRoom", JSON.stringify(data.room));
    document.getElementById("roomDialogOverlay")?.remove();
    document.getElementById("roomDialog")?.remove();
    


    //create room interface
    // Поле и панели должны существовать до показа поступающих данных партии.
    await createGameScreen();

    //ask room state
    //askRoomState(data.room.id); // ask room state from server →😊 maybe in createGameInterface() function

}

// При отказе в подключении обрабатывает ошибку комнаты и возвращает игрока к дальнейшему выбору.
export async function gotErrorRoomConnection(data) {
    /* Server:
                sendToSocket(socket, { command: "errRoomConnection", text: "Player is not allowed to connect to this room" });
    */
    //console.log("gotErrorRoomConnection:", data.text);
    // После отказа не продолжаем открывать комнату по старой ссылке.
    askLobby();
}


// Когда нужен список комнат, отправляет запрос лобби. После завершения не передаёт вызывающему коду
// отдельного результата.
export async function askLobby() {
    // Запрашиваем доступные столы для экрана выбора игры.
    sendtoServer("requestLobby", {text: "requestLobby"});
}

// После получения списка комнат подготавливает и показывает лобби. После завершения не передаёт вызывающему
// коду отдельного результата.
export async function gotLobby(data, context = {}) {
    /* Server:
                sendToSocket(socket, { command: "rooms", rooms: playerRooms });
    */
  
    // Ответ дополнительного соединения не должен подменить список комнат основного пользователя.
    if (context.primary === false) return;
    const playerID = Number(data.playerID ?? context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null"));
    // Обновляем уже открытый список или создаём его при первом входе.
    const rooms = (data.rooms ?? []).map(room => ({ ...room, accountIDs: [playerID] }));
    if (!document.querySelector("#lobby_Table")) createLobbyScreen(rooms);
    else renderLobbyRooms(rooms);
}




// Перед восстановлением игры просит у сервера полное состояние комнаты. После завершения не передаёт
// вызывающему коду отдельного результата.
export async function askRoomState(RoomID) {
    // Для восстановления текущей позиции нужен ответ именно для открытого стола.
    const playerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    sendtoServer("requestRoomState", { roomID: RoomID, playerID }, playerID);
}

// После получения снимка передаёт его игровой логике клиента для обновления экрана. После завершения не
// передаёт вызывающему коду отдельного результата.
async function gotRoomState(RoomState) {
    //console.log("Server roomState:", RoomID);
    // Здесь вы можете обработать состояние комнаты, например, обновить интерфейс игры
    // Например:
    // updateGameInterface(roomState);
    // Сначала восстанавливаем поле и личную панель по полному состоянию комнаты.
    updateRoomState(RoomState);
    // При переподключении бой мог остаться незавершённым. Возвращаем окно на ту же стадию.
    if (RoomState.activeBattle) showBattleWindow(RoomState.activeBattle, JSON.parse(localStorage.getItem("activePlayer")));
    else if (document.getElementById("battleWindow")?.dataset.battleStatus !== "complete") closeBattleWindow();

}



// Когда карты нет в браузере или она устарела, запрашивает её у сервера по имени. После завершения не
// передаёт вызывающему коду отдельного результата.
export async function askMapData(MapName) {
    // Постоянную схему карты можно получить независимо от движений армии.
    sendtoServer("requestMapData", { mapName: MapName });
}


// После загрузки сохраняет сведения о карте и передаёт их для отрисовки. После завершения не передаёт
// вызывающему коду отдельного результата.
async function gotMapData(input) {
    //console.log("Server mapData:", data);
    // Здесь вы можете обработать данные карты, например, обновить интерфейс игры
    // Например:
    // updateGameInterface(mapData);
    //console.log("input: ",input);
    // Копию сохраняем по имени карты, чтобы повторный вход мог показать её сразу.
    localStorage.setItem("mapData_" + input.data.name, JSON.stringify(input.data));
    createMap(input.data);
    // Игроки и карта могут прийти в любом порядке. Когда оба ответа есть, размещаем фигуры.
    if (activeGameState?.playersState && activeTerritoriesState) {
        drawRoomState(activeTerritoriesState, activeGameState.playersState);
    }
}


// При обновлении комнаты отсеивает повторы и направляет изменение обработчику нужного события. Может вернуть
// результат этого обработчика.
export async function gotRoomUPD(input) {
    // Два аккаунта могут получить одно перемещение. По номеру обновления исключаем двойное списание людей.
    const signature = input.updateID ?? `${input.phase}:${input.updInfo?.roomID ?? ""}:${input.updInfo?.playerID ?? ""}:${input.updInfo?.territoryID ?? ""}:${input.updInfo?.event ?? ""}`;
    if (handledRoomUpdates.has(signature)) return;
    handledRoomUpdates.add(signature);
    // Для быстрых повторов достаточно последних 500 событий. Старые номера освобождают место.
    if (handledRoomUpdates.size > 500) handledRoomUpdates.delete(handledRoomUpdates.values().next().value);
    switch (input.phase) {
        // Начисление меняет доступные для найма деньги.
        case "balance":  {return  updateMoney(input.updInfo);}
        // Передвижение затрагивает сразу две земли и иногда личные фигуры.
        case "move":    {return   moveFromTo(input.updInfo);}
        // Перед показом бросков обновляем общую позицию, если сервер прислал её вместе с боем.
        case "attack":  {
            if (input.updInfo.roomState) updateRoomState(input.updInfo.roomState, input.updInfo.battle?.gloryAwards ?? []);
            else if (Object.hasOwn(input.updInfo, "phaseUndo")) {
                activeGameState.activeTurn ??= {};
                activeGameState.activeTurn.phaseUndo = input.updInfo.phaseUndo;
                updateRoomPhaseUndo(input.updInfo.phaseUndo);
            }
            handleBattleUpdate(input.updInfo.battle);
            return;
        }
        // После решения о разделе награды сверяем обе карточки, даже если игрок отказался делиться.
        case "gloryShare": {
            if (activeGameState && Number(activeGameState.roomID) === Number(input.updInfo.roomID)) {
                const organizer = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.organizerID));
                const helper = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.helperID));
                // Берём итоговые очки обоих участников, чтобы повторный ответ не прибавил помощнику ещё одно очко.
                if (organizer) organizer.gloryPoints = Number(input.updInfo.organizerGlory) || 0;
                if (helper) helper.gloryPoints = Number(input.updInfo.helperGlory) || 0;
                // Обновляем личную панель именно того, кто сейчас выбран на устройстве.
                const localID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
                const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localID);
                if (localPlayer) updateBossPanel(localPlayer);
            }
            // Сообщение о разделе показываем с учётом роли игрока в этом бою.
            const playerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            showDoubleAttackGloryResult(input.updInfo, playerID);
            maybeClaimGameVictory();
            return;
        }
        // Исправление администратора применяем к указанной комнате, сохраняя всё, что он не менял.
        case "adminEdit": {
            if (!activeGameState || Number(activeGameState.roomID) !== Number(input.updInfo?.roomID)) return;
            applyRoomDelta(input.updInfo);
            drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
            // После правки на поле и в личной панели не должны остаться разные числа.
            const localID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localID);
            if (localPlayer) updateBossPanel(localPlayer);
            updateGameStatusText();
            return;
        }
        // Полицейский отчёт может одновременно изменить напряжение, гарнизоны и список арестованных.
        case "police":  {
            applyPoliceUpdate(input.updInfo);
            return;
        }
        // Каждое подтверждение потери определяет, нужен ли новый выбор участка.
        case "wageLoss": {
            applyWageLossUpdate(input.updInfo);
            return;
        }
        // Возвращённая фигура должна исчезнуть из тюрьмы и появиться на поле.
        case "prisonRelease": {
            applyPoliceUpdate(input.updInfo);
            return;
        }
        // При отмене восстанавливаем и владения, и возможности ходящего игрока.
        case "phaseUndo": {
            if (input.updInfo.roomDelta) applyRoomDelta(input.updInfo);
            else if (input.updInfo.roomState) updateRoomState(input.updInfo.roomState);
            return;
        }
        // Пополнение гарнизона показываем после подтверждения оплаты.
        case "hire":    {
            updateHire(input.updInfo);
            return;
        }
        // Первый шаг подготовки может заменить всё поле. Позже достаточно применить один выбор.
        case "initialSetup": {
            if (input.updInfo.roomState) updateRoomState(input.updInfo.roomState);
            else applyInitialSetupDelta(input.updInfo);
            renderCurrentLocalHand();
            return;
        }
        // В новой фазе могут одновременно вернуться заключённые и измениться баланс.
        case "nextPhase":{
            nextPhase(input.updInfo);
            if (input.updInfo.prisonEvents?.length) {
                drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
                showPrisonNotice(input.updInfo.prisonEvents);
            }
            renderCurrentLocalHand();
            return;
        }
        // Награда за задание влияет на счёт всей комнаты, но саму карту соперникам не раскрываем.
        case "questScore": {
            if (!activeGameState || Number(activeGameState.roomID) !== Number(input.updInfo?.roomID)) return;
            const awardedPlayer = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.award?.playerID));
            // Итоговые очки и возможную победу берём из одного события.
            if (awardedPlayer && input.updInfo.award?.total !== undefined) awardedPlayer.gloryPoints = Number(input.updInfo.award.total) || 0;
            if (input.updInfo.gloryWinner !== undefined) activeGameState.gameState.gloryWinner = input.updInfo.gloryWinner;
            if (input.updInfo.gameResult !== undefined) activeGameState.gameState.gameResult = input.updInfo.gameResult;
            // Личная панель относится к выбранному аккаунту, даже если награду получил соперник.
            const localPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localPlayerID);
            if (localPlayer) updateBossPanel(localPlayer);
            // Для сообщения о славе важно показать имя получателя.
            if (input.updInfo.award) {
                const recipient = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.award.playerID));
                showGloryAwardNotice(input.updInfo.award, recipient?.name, input.updInfo.questText);
            }
            maybeClaimGameVictory();
            return;
        }
        // Объявляем конец только той партии, которая сейчас открыта.
        case "gameResult": {
            if (!activeGameState || Number(activeGameState.roomID) !== Number(input.updInfo?.roomID)) return;
            if (input.updInfo.gameResult !== undefined) activeGameState.gameState.gameResult = input.updInfo.gameResult;
            if (input.updInfo.gloryWinner !== undefined) activeGameState.gameState.gloryWinner = input.updInfo.gloryWinner;
            // Приводим личную панель в соответствие с окончательным счётом.
            const localPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localPlayerID);
            if (localPlayer) updateBossPanel(localPlayer);
            updateGameStatusText();
            return;
        }
        default: console.log("[ ERR ] Unknown type:", input);
    }

}


// По подтверждению движения меняет местные данные отряда и запускает перемещение фигур на карте. Значение не
// возвращает.
export function moveFromTo(gotMoveInfo){
    // При движении может измениться право отмены. Отсутствующее поле не должно затирать прежний ответ.
    if (Object.hasOwn(gotMoveInfo, "phaseUndo")) updateRoomPhaseUndo(gotMoveInfo.phaseUndo);
    if(gotMoveInfo.boss){
        upd_moveBoss(gotMoveInfo);
        animation_moveBoss(gotMoveInfo);
    }
    if(gotMoveInfo.general){
        // Владелец и точка выхода помогают найти именно ту фигуру, которую нужно переместить.
        const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(gotMoveInfo.playerID));
        gotMoveInfo.generalIndex = player?.generals?.findIndex(g => Number(g.pos) === Number(gotMoveInfo.fromTerrID)) ?? -1;
        upd_moveGeneral(gotMoveInfo);
        animation_moveGeneral(gotMoveInfo);
    }
    if(gotMoveInfo.bandits>0){
        upd_moveBandits(gotMoveInfo);
        animation_moveBandits(gotMoveInfo);
    }
    // При полном уходе на старом участке нужно убрать цвет владельца после перемещения.
    if (gotMoveInfo.abandonedTerrID !== undefined) {
        const roomID = Number(activeGameState.roomID);
        window.setTimeout(() => {
            // За время анимации пользователь мог сменить стол. Не рисуем старые фигуры в новой комнате.
            if (Number(activeGameState?.roomID) !== roomID) return;
            drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
            // Личная панель должна отражать уже завершившееся перемещение.
            const localPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localPlayerID);
            if (localPlayer) updateBossPanel(localPlayer);
        // Даём движению одну секунду до выполнения этого шага.
        }, 1000);
    }

}






// При смене фазы передаёт новые данные хода игровой логике и обновляет экран. Значение не возвращает.
export function nextPhase(gotNextPhaseInfo){
    // Если пришли только изменения, применяем их к текущей позиции. Полная запись заменяет позицию целиком.
    if (gotNextPhaseInfo?.roomDelta) applyRoomDelta(gotNextPhaseInfo);
    else if (gotNextPhaseInfo?.roomState) updateRoomState(gotNextPhaseInfo.roomState);
    // Если вместе с фазой не пришли данные поля, запрашиваем их отдельно.
    else {
        const roomID = Number(activeGameState?.roomID ?? gotNextPhaseInfo?.roomID);
        if (roomID) askRoomState(roomID);
    }
    gotNextPhase(gotNextPhaseInfo);

}
