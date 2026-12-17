//import { CR_authoriseMe, CR_loginClient, CR_newClientRegistration } from "./gameLogic/serverLoginRequest.js";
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


const handledRoomUpdates = new Set();
const questHands = new Map();
const submittedQuestClaims = new Set();
const promptedQuestCompletions = new Set();
const declinedQuestCompletions = new Set();
const pendingQuestTurns = new Set();
const pendingQuestPromptChoices = new Map();
const questPromptQueue = [];
let questPromptActive = false;
let questPromptTimer = null;

function questConditionMatches(condition, facts) {
    for (const [key, expected] of Object.entries(condition ?? {})) {
        const actual = facts[key];
        if (key === "success" || typeof expected === "boolean") {
            if (Boolean(actual) !== Boolean(expected)) return false;
            continue;
        }
        if (typeof expected === "string" && !/^\s*(<=|>=|<|>|=)?\s*-?\d+\s*$/.test(expected)) {
            if (actual !== expected) return false;
            continue;
        }
        let comparator;
        if (typeof expected === "number") comparator = value => value === expected;
        else {
            const match = String(expected).match(/^\s*(<=|>=|<|>|=)?\s*(-?\d+)\s*$/);
            if (!match) return false;
            const operator = match[1] || "=", target = Number(match[2]);
            comparator = value => ({ "<": value < target, ">": value > target, "<=": value <= target,
                ">=": value >= target, "=": value === target })[operator];
        }
        const numericActual = Number(actual);
        if (!Number.isFinite(numericActual) || !comparator(numericActual)) return false;
    }
    return true;
}

function questTurnKey(roomID, playerID, turnSerial, deckId = "") {
    return String(roomID) + ":" + String(deckId) + ":" + String(playerID) + ":" + String(turnSerial);
}

function questPromptKey(roomID, playerID, turnSerial, instanceId, deckId = "") {
    return questTurnKey(roomID, playerID, turnSerial, deckId) + ":" + String(instanceId);
}

function submitQuestClaim(playerID, candidates, turnSerial = null, deckId = null) {
    const claims = candidates.map(candidate => ({ instanceId: candidate.card.instanceId, eventId: candidate.eventId ?? null }));
    const key = String(playerID) + ":" + claims.map(claim => claim.instanceId).join(",") + ":" + String(turnSerial ?? "");
    if (submittedQuestClaims.has(key)) return false;
    submittedQuestClaims.add(key);
    const room = JSON.parse(localStorage.getItem("activeRoom") || "null");
    if (!room || !sendtoServer("claimQuest", { roomID: room.id, claims, turnSerial, deckId }, Number(playerID))) {
        submittedQuestClaims.delete(key);
        return false;
    }
    return true;
}

function removeQueuedQuestPrompts(turnKey) {
    for (let index = questPromptQueue.length - 1; index >= 0; index--) {
        if (questPromptQueue[index].turnKey === turnKey) questPromptQueue.splice(index, 1);
    }
}

function showNextQuestPrompt() {
    if (questPromptActive) return;
    while (questPromptQueue.length) {
        const candidate = questPromptQueue.shift();
        if (pendingQuestTurns.has(candidate.turnKey)) {
            questPromptQueue.unshift(candidate);
            return;
        }
        const activeRoomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
        if (activeRoomID !== candidate.roomID) continue;
        const choices = [candidate];
        for (let index = 0; index < questPromptQueue.length;) {
            if (questPromptQueue[index].turnKey === candidate.turnKey) choices.push(...questPromptQueue.splice(index, 1));
            else index += 1;
        }
        questPromptActive = true;
        showQuestCompletionPrompt(choices, selected => {
            if (!selected?.length) return;
            pendingQuestTurns.add(candidate.turnKey);
            const selectedKeys = new Set(selected.map(choice => choice.promptKey));
            const remainingChoices = choices.filter(choice => !selectedKeys.has(choice.promptKey));
            if (remainingChoices.length) pendingQuestPromptChoices.set(candidate.turnKey, remainingChoices);
            for (let index = questPromptQueue.length - 1; index >= 0; index--) {
                if (selectedKeys.has(questPromptQueue[index].promptKey)) questPromptQueue.splice(index, 1);
            }
            if (!submitQuestClaim(candidate.playerID, selected, candidate.turnSerial, candidate.deckId)) {
                pendingQuestTurns.delete(candidate.turnKey);
                pendingQuestPromptChoices.delete(candidate.turnKey);
                for (const choice of selected) promptedQuestCompletions.delete(choice.promptKey);
                const status = document.getElementById("questPanelStatus");
                if (status) status.textContent = "Не удалось отправить выполнение квеста. Попробуйте ещё раз.";
                questPromptQueue.unshift(...selected, ...remainingChoices);
                questPromptActive = false;
                scheduleNextQuestPrompt();
                return;
            }
            questPromptActive = false;
            // Wait for the server response before prompting for more cards in this turn.
        }, () => {
            for (const choice of choices) declinedQuestCompletions.add(choice.promptKey);
            questPromptActive = false;
            scheduleNextQuestPrompt();
        }, candidate.playerLabel);
        return;
    }
}

function scheduleNextQuestPrompt() {
    if (questPromptActive || questPromptTimer !== null) return;
    questPromptTimer = setTimeout(() => {
        questPromptTimer = null;
        showNextQuestPrompt();
    }, 0);
}

function offerQuestCompletion(playerID, card, eventId, turnSerial, roomID, deckId) {
    const serial = Number(turnSerial);
    if (!Number.isInteger(serial) || serial < 1) return;
    const turnKey = questTurnKey(roomID, playerID, serial, deckId);
    const promptKey = questPromptKey(roomID, playerID, serial, card.instanceId, deckId);
    if (declinedQuestCompletions.has(promptKey) || promptedQuestCompletions.has(promptKey)) return;
    promptedQuestCompletions.add(promptKey);
    const playerName = activeGameState?.playersState?.find(player => Number(player.id) === Number(playerID))?.name;
    questPromptQueue.push({ roomID: Number(roomID), playerID: Number(playerID), turnSerial: serial,
        turnKey, promptKey, card, eventId, deckId,
        playerLabel: playerName ? "Игрок: " + playerName : "Игрок " + playerID });
    scheduleNextQuestPrompt();
}

function stateClaims() {
    if (!activeGameState) return;
    const roomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
    const selectedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null") ?? activeGameState.gameState?.activePlayer);
    for (const [playerID, entry] of questHands) {
        if (Number(entry.roomID) !== roomID || Number(playerID) !== selectedPlayerID) continue;
        const cards = entry.cards;
        const player = activeGameState.playersState?.find(item => Number(item.id) === Number(playerID));
        if (!player) continue;
        const owned = (activeGameState.territoriesState ?? []).filter(item => Number(item.owner) === Number(playerID));
        const regions = new Map();
        for (const territory of (activeGameState.territoriesState ?? []).filter(item => Number(item.id) > 0)) {
            const region = Number(territory.region);
            const count = regions.get(region) ?? { total: 0, mine: 0 };
            count.total += 1;
            if (Number(territory.owner) === Number(playerID)) count.mine += 1;
            regions.set(region, count);
        }
        const facts = { bandits: owned.reduce((sum, item) => sum + (Number(item.bandits) || 0), 0)
            + (Array.isArray(player.prisoners) ? player.prisoners : []).reduce((sum, item) => sum + (Number(item.bandits) || 0), 0),
            districts: new Set(owned.map(item => Number(item.region)).filter(Number.isFinite)).size,
            monopoly: [...regions.values()].some(item => item.total > 0 && item.mine === item.total) };
        for (const card of cards) if (card.definition?.phase === "state" && questConditionMatches(card.definition.condition, facts)) {
            offerQuestCompletion(playerID, card, null, entry.turnSerial, roomID, entry.deckId);
        }
    }
}

window.addEventListener("device-active-account-changed", renderCurrentLocalHand);

function checkQuestEvidence(message, accountID) {
    const playerID = Number(accountID ?? message.event?.playerID);
    const roomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
    if (playerID !== Number(message.event?.playerID) || roomID !== Number(message.roomID)) return;
    for (const card of questHands.get(playerID)?.cards ?? []) if (card.definition?.phase === message.event.phase
        && questConditionMatches(card.definition.condition, message.event)) {
        offerQuestCompletion(playerID, card, message.event.eventId, message.event.turnSerial, roomID, message.event.deckId);
    }
}

function renderCurrentLocalHand() {
    const playerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null") ?? activeGameState?.gameState?.activePlayer);
    const roomID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id);
    const entry = questHands.get(playerID);
    renderQuestCards(Number(entry?.roomID) === roomID ? entry.cards : []);
}

export async function client_AntwortFromServer(input, context = {}) {
    console.log("[ IN  ]:", input);
    switch (input.command) {
        case "message":     {return     gotMessage(input);}
        case "token":       {return     gotToken(input);}
        case "errAuth":   {return     gotErrorAuth(input);}
        case "auth":        {return     gotAuthorisation(input, context);}
        case "errLogin":  {return     gotErrorLogin(input);}
        case "registrationSuccess": {
            window.dispatchEvent(new CustomEvent("auth-message", { detail: { text: input.text, error: false } }));
            return;
        }
        case "errRegistration": {
            window.dispatchEvent(new CustomEvent("auth-message", { detail: { text: input.text, error: true } }));
            return;
        }

        case "errRoomConnection":  {return     gotErrorRoomConnection(input);}
        case "RoomConnection":  {return     gotRoomConnection(input, context);}
        case "lobby":       {return     gotLobby(input, context);}
        case "roomSearchResults": {
            window.dispatchEvent(new CustomEvent("room-search-results", { detail: input }));
            return;
        }
        case "availableMaps": {
            window.dispatchEvent(new CustomEvent("available-maps", { detail: input }));
            return;
        }
        case "roomActionError": {
            window.dispatchEvent(new CustomEvent("room-action-error", { detail: input }));
            return;
        }
        case "roomInvitation": window.dispatchEvent(new CustomEvent("room-invitation", {
            detail: { ...input, playerID: Number(context.playerID ?? input.playerID) }
        })); return;
        case "roomInviteSent": window.dispatchEvent(new CustomEvent("room-invite-sent", { detail: input })); return;
        case "roomState":   {return     gotRoomState(input.data);}
        case "adminQuestResult":
            window.dispatchEvent(new CustomEvent("admin-quest-result", { detail: input }));
            return;
        case "roomSettingsUpdated": {
            const currentRoom = JSON.parse(localStorage.getItem("activeRoom") || "null");
            if (currentRoom && Number(currentRoom.id) === Number(input.room?.id)) {
                localStorage.setItem("activeRoom", JSON.stringify({ ...currentRoom, ...input.room }));
                window.dispatchEvent(new CustomEvent("room-settings-updated", { detail: input }));
                if (!input.membersChanged) sendtoServer("requestMapData", { mapName: input.room.map });
            }
            return;
        }
        case "questHand": {
            const playerID = Number(context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null"));
            questHands.set(playerID, { roomID: Number(input.roomID), cards: input.cards ?? [],
                turnSerial: Number(input.turnSerial) || 0, deckId: input.deckId ?? null });
            if (playerID === Number(JSON.parse(localStorage.getItem("activePlayer") || "null"))) renderCurrentLocalHand();
            if (!activeGameState?.gameState?.setup) stateClaims();
            return;
        }
        case "questEvidence": return checkQuestEvidence(input, context.playerID);
        case "questResult": {
            const playerID = Number(context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const roomID = Number(input.roomID);
            if ((input.ok || input.reason === "staleDeck")
                && Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.id) === roomID) {
                const currentTurnSerial = Number(input.currentTurnSerial ?? questHands.get(playerID)?.turnSerial) || 0;
                questHands.set(playerID, { roomID, cards: input.cards ?? questHands.get(playerID)?.cards ?? [], turnSerial: currentTurnSerial,
                    deckId: input.deckId ?? input.requestDeckId ?? questHands.get(playerID)?.deckId ?? null });
            }
            for (const key of submittedQuestClaims) if (key.startsWith(String(playerID) + ":")) submittedQuestClaims.delete(key);
            if (input.turnSerial !== undefined) {
                const deckId = input.requestDeckId ?? input.deckId ?? questHands.get(playerID)?.deckId;
                const turnKey = questTurnKey(roomID, playerID, input.turnSerial, deckId);
                pendingQuestTurns.delete(turnKey);
                const remainingChoices = pendingQuestPromptChoices.get(turnKey) ?? [];
                pendingQuestPromptChoices.delete(turnKey);
                if (input.ok && remainingChoices.length) questPromptQueue.push(...remainingChoices);
                for (const instanceId of input.instanceIds ?? [input.instanceId]) {
                    if (instanceId) promptedQuestCompletions.delete(questPromptKey(roomID, playerID, input.turnSerial, instanceId, deckId));
                }
                if (!input.ok) {
                    for (let index = questPromptQueue.length - 1; index >= 0; index--) {
                        if (questPromptQueue[index].turnKey === turnKey) questPromptQueue.splice(index, 1);
                    }
                }
            }
            renderCurrentLocalHand();
            maybeClaimGameVictory();
            const status = document.getElementById("questPanelStatus");
            if (status) status.textContent = input.ok
                ? `Засчитано квестов: ${(input.awards ?? []).length || 1} · +${(input.awards ?? []).reduce((sum, item) => sum + (Number(item.award?.amount) || 0), Number(input.award?.amount) || 0)} очков славы.`
                : (input.text ?? "Квест пока не засчитан.");
            scheduleNextQuestPrompt();
            return;
        }
        case "gameVictoryClaimResult": {
            handleGameVictoryClaimResult(input);
            return;
        }
        case "policeReleaseChoice": {
            applyPoliceUpdate(input);
            beginPrisonReleaseChoice(input.choices);
            alert(input.choices?.[0]?.kind === "boss"
                ? "Босс освобождён. Выберите свою территорию, куда он и его бандиты вернутся."
                : "Генерал освобождён. Выберите соседнюю территорию босса для возвращения.");
            return;
        }
        case "mapData":     {return     gotMapData(input);}
       

        case "roomUPD": {return     gotRoomUPD(input.data);}
        case "battleError": { alert(input.text || "Ошибка обработки боя."); return; }
        case "hireError": { alert(input.text || "Недостаточно денег для выбранного найма."); return; }
        case "doubleAttack": { handleDoubleAttackEvent(input, context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null")); return; }
        
        default:
            console.log("Server unknown event:", input);
    }

}

export async function gotMessage(data) { console.log("serverMessage:", data); }



export async function gotToken(data) {
    /* Server:
                sendToSocket(socket, { command: "token", token: player.token });
    */
    updateToken(data.token);
    authoriseOnServer();
}


export async function gotErrorLogin(data) {
    /* Server:
                sendToSocket(socket, { command: "errorLogin", type: "login" });     
    */
    window.dispatchEvent(new CustomEvent("device-account-error", { detail: data.text || "Неверный логин или пароль." }));
}


export async function gotErrorAuth(data) {
    /* Server:
                sendToSocket(socket, { command: "errorAuth", text: "Authorisation failed" });
    */
    createLoginScreen();
}


export async function gotAuthorisation(data, context = {}) {
    /* Server:
                sendToSocket(socket, { command: "auth", success: true });
    */
    /*
    1- check if have aktive room
    1.1 if yes, connect to room
    1.2 if no, ask for room selection
    */
   registerPrimaryAccount(data.playerID);
   updateDeviceTopBar(data.playerID);
   let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
   if (activeRoom) {
        // Connect to the active room
        askConnectToRoom(activeRoom.id, data.playerID);
   } else {
        // Ask for room selection
        requestPrimaryLobby();
   }
}

export async function askConnectToRoom(RoomID, playerID = null) {
    sendtoServer("connectRoom", { roomID: RoomID, playerID }, playerID);
}


export async function gotRoomConnection(data, context = {}) {
    /* Server:
        sendToPlayer(playerID, { command: "RoomConnection", roomID: roomID });
    */ 
    //console.log("gotRoomConnection:", data);
    const accountID = Number(context.playerID ?? data.playerID ?? getPrimaryDeviceAccountID());
    if (context.primary === false) {
        if (!accountID || Number(data.playerID) !== accountID) return;
        // A secondary account only opens a room when that account explicitly joined it.
        localStorage.setItem("activePlayer", JSON.stringify(accountID));
    } else {
        const primaryID = getPrimaryDeviceAccountID();
        if (primaryID && accountID !== primaryID) return;
        if (primaryID) localStorage.setItem("activePlayer", JSON.stringify(primaryID));
    }
    localStorage.setItem("activeRoom", JSON.stringify(data.room));
    document.getElementById("roomDialogOverlay")?.remove();
    document.getElementById("roomDialog")?.remove();
    


    //create room interface
    await createGameScreen();

    //ask room state
    //askRoomState(data.room.id); // ask room state from server →😊 maybe in createGameInterface() function

}

export async function gotErrorRoomConnection(data) {
    /* Server:
                sendToSocket(socket, { command: "errRoomConnection", text: "Player is not allowed to connect to this room" });
    */
    //console.log("gotErrorRoomConnection:", data.text);
    askLobby();
}


export async function askLobby() {
    sendtoServer("requestLobby", {text: "requestLobby"});
}

export async function gotLobby(data, context = {}) {
    /* Server:
                sendToSocket(socket, { command: "rooms", rooms: playerRooms });
    */
  
    if (context.primary === false) return;
    const playerID = Number(data.playerID ?? context.playerID ?? JSON.parse(localStorage.getItem("activePlayer") || "null"));
    const rooms = (data.rooms ?? []).map(room => ({ ...room, accountIDs: [playerID] }));
    if (!document.querySelector("#lobby_Table")) createLobbyScreen(rooms);
    else renderLobbyRooms(rooms);
}




export async function askRoomState(RoomID) {
    const playerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    sendtoServer("requestRoomState", { roomID: RoomID, playerID }, playerID);
}

async function gotRoomState(RoomState) {
    //console.log("Server roomState:", RoomID);
    // Здесь вы можете обработать состояние комнаты, например, обновить интерфейс игры
    // Например:
    // updateGameInterface(roomState);
    updateRoomState(RoomState);
    if (RoomState.activeBattle) showBattleWindow(RoomState.activeBattle, JSON.parse(localStorage.getItem("activePlayer")));
    else if (document.getElementById("battleWindow")?.dataset.battleStatus !== "complete") closeBattleWindow();

}



export async function askMapData(MapName) {
    sendtoServer("requestMapData", { mapName: MapName });
}


async function gotMapData(input) {
    //console.log("Server mapData:", data);
    // Здесь вы можете обработать данные карты, например, обновить интерфейс игры
    // Например:
    // updateGameInterface(mapData);
    //console.log("input: ",input);
    localStorage.setItem("mapData_" + input.data.name, JSON.stringify(input.data));
    createMap(input.data);
    if (activeGameState?.playersState && activeTerritoriesState) {
        drawRoomState(activeTerritoriesState, activeGameState.playersState);
    }
}


export async function gotRoomUPD(input) {
    const signature = input.updateID ?? `${input.phase}:${input.updInfo?.roomID ?? ""}:${input.updInfo?.playerID ?? ""}:${input.updInfo?.territoryID ?? ""}:${input.updInfo?.event ?? ""}`;
    if (handledRoomUpdates.has(signature)) return;
    handledRoomUpdates.add(signature);
    if (handledRoomUpdates.size > 500) handledRoomUpdates.delete(handledRoomUpdates.values().next().value);
    switch (input.phase) {
        case "balance":  {return  updateMoney(input.updInfo);}
        case "move":    {return   moveFromTo(input.updInfo);}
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
        case "gloryShare": {
            if (activeGameState && Number(activeGameState.roomID) === Number(input.updInfo.roomID)) {
                const organizer = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.organizerID));
                const helper = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.helperID));
                if (organizer) organizer.gloryPoints = Number(input.updInfo.organizerGlory) || 0;
                if (helper) helper.gloryPoints = Number(input.updInfo.helperGlory) || 0;
                const localID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
                const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localID);
                if (localPlayer) updateBossPanel(localPlayer);
            }
            const playerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            showDoubleAttackGloryResult(input.updInfo, playerID);
            maybeClaimGameVictory();
            return;
        }
        case "adminEdit": {
            if (!activeGameState || Number(activeGameState.roomID) !== Number(input.updInfo?.roomID)) return;
            applyRoomDelta(input.updInfo);
            drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
            const localID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localID);
            if (localPlayer) updateBossPanel(localPlayer);
            updateGameStatusText();
            return;
        }
        case "police":  {
            applyPoliceUpdate(input.updInfo);
            return;
        }
        case "wageLoss": {
            applyWageLossUpdate(input.updInfo);
            return;
        }
        case "prisonRelease": {
            applyPoliceUpdate(input.updInfo);
            return;
        }
        case "phaseUndo": {
            if (input.updInfo.roomDelta) applyRoomDelta(input.updInfo);
            else if (input.updInfo.roomState) updateRoomState(input.updInfo.roomState);
            return;
        }
        case "hire":    {
            updateHire(input.updInfo);
            return;
        }
        case "initialSetup": {
            if (input.updInfo.roomState) updateRoomState(input.updInfo.roomState);
            else applyInitialSetupDelta(input.updInfo);
            renderCurrentLocalHand();
            return;
        }
        case "nextPhase":{
            nextPhase(input.updInfo);
            if (input.updInfo.prisonEvents?.length) {
                drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
                showPrisonNotice(input.updInfo.prisonEvents);
            }
            renderCurrentLocalHand();
            return;
        }
        case "questScore": {
            if (!activeGameState || Number(activeGameState.roomID) !== Number(input.updInfo?.roomID)) return;
            const awardedPlayer = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.award?.playerID));
            if (awardedPlayer && input.updInfo.award?.total !== undefined) awardedPlayer.gloryPoints = Number(input.updInfo.award.total) || 0;
            if (input.updInfo.gloryWinner !== undefined) activeGameState.gameState.gloryWinner = input.updInfo.gloryWinner;
            if (input.updInfo.gameResult !== undefined) activeGameState.gameState.gameResult = input.updInfo.gameResult;
            const localPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localPlayerID);
            if (localPlayer) updateBossPanel(localPlayer);
            if (input.updInfo.award) {
                const recipient = activeGameState.playersState?.find(player => Number(player.id) === Number(input.updInfo.award.playerID));
                showGloryAwardNotice(input.updInfo.award, recipient?.name, input.updInfo.questText);
            }
            maybeClaimGameVictory();
            return;
        }
        case "gameResult": {
            if (!activeGameState || Number(activeGameState.roomID) !== Number(input.updInfo?.roomID)) return;
            if (input.updInfo.gameResult !== undefined) activeGameState.gameState.gameResult = input.updInfo.gameResult;
            if (input.updInfo.gloryWinner !== undefined) activeGameState.gameState.gloryWinner = input.updInfo.gloryWinner;
            const localPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localPlayerID);
            if (localPlayer) updateBossPanel(localPlayer);
            updateGameStatusText();
            return;
        }
        default: console.log("[ ERR ] Unknown type:", input);
    }

}


export function moveFromTo(gotMoveInfo){
    if (Object.hasOwn(gotMoveInfo, "phaseUndo")) updateRoomPhaseUndo(gotMoveInfo.phaseUndo);
    if(gotMoveInfo.boss){
        upd_moveBoss(gotMoveInfo);
        animation_moveBoss(gotMoveInfo);
    }
    if(gotMoveInfo.general){
        const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(gotMoveInfo.playerID));
        gotMoveInfo.generalIndex = player?.generals?.findIndex(g => Number(g.pos) === Number(gotMoveInfo.fromTerrID)) ?? -1;
        upd_moveGeneral(gotMoveInfo);
        animation_moveGeneral(gotMoveInfo);
    }
    if(gotMoveInfo.bandits>0){
        upd_moveBandits(gotMoveInfo);
        animation_moveBandits(gotMoveInfo);
    }
    if (gotMoveInfo.abandonedTerrID !== undefined) {
        const roomID = Number(activeGameState.roomID);
        window.setTimeout(() => {
            if (Number(activeGameState?.roomID) !== roomID) return;
            drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
            const localPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
            const localPlayer = activeGameState.playersState?.find(player => Number(player.id) === localPlayerID);
            if (localPlayer) updateBossPanel(localPlayer);
        }, 1000);
    }

}






export function nextPhase(gotNextPhaseInfo){
    if (gotNextPhaseInfo?.roomDelta) applyRoomDelta(gotNextPhaseInfo);
    else if (gotNextPhaseInfo?.roomState) updateRoomState(gotNextPhaseInfo.roomState);
    else {
        const roomID = Number(activeGameState?.roomID ?? gotNextPhaseInfo?.roomID);
        if (roomID) askRoomState(roomID);
    }
    gotNextPhase(gotNextPhaseInfo);

}
