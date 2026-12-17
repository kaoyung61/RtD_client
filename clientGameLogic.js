import {    activeMapData,
            drawRoomState, updateBossPanel, updateGameStatusText, showPoliceTensionReport,
            showBalanceWindow,
            showMoveTerrTarget , showMoveWindow, showAbandonTerritoryWindow,
            showAttackTerrTarget, showAttackWindow, showBattleWindow,
            showDoubleAttackOfferComposer, showDoubleAttackNegotiation,
            showDoubleAttackDeclined,
            showDoubleAttackTargets, showMapSelectionHint, closeMapSelectionHint,
            showHireWindow, animation_hireBandits, animation_hireGeneral,
            showAllTerrTarget,
            clearAllTerrTarget, showBattleRetreatTargets, showPrisonReleaseTargets, showInitialSetupTargets,
            showInitialSetupPrompt, closeInitialSetupPrompt, showWageLossTargets,
            showPrisonNotice, showDoubleAttackGloryChoice } from "./ui/clientGameScreen.js";

import { sendtoServer, getDeviceAccounts } from "./clientNetwork.js";
import { updateDeviceTopBar, updateRoomAdminState, updateRoomPhaseUndo } from "./ui/clientShell.js";

export let activeTerritoriesState;
export let activeGameState;
export let myPlayerInfo;
//export let activeTerr;
export let moveInfo = {};
export let attackInfo = {};
export let hireArchive = [];
const pendingVictoryClaims = new Set();
const policeAutoRollRequests = new Set();

export function maybeClaimGameVictory(awardOrder = []) {
    const state = activeGameState?.gameState;
    const settings = activeGameState?.gameSettings ?? {};
    if (!activeGameState || !state || state.gameResult || state.gloryWinner || state.pendingDoubleAttackGlory) return;
    if (state.activePhase === "setup" || state.activePhase === "lobby" || state.setup?.stage !== "complete" && state.setup) return;
    const roomID = Number(activeGameState.roomID ?? activeGameState.id);
    const target = Math.max(1, Math.floor(Number(settings.gloryToWin) || 10));
    const playerOrder = (settings.playerOrder ?? []).map(Number);
    const players = activeGameState.playersState ?? [];
    const awardedIDs = (awardOrder ?? []).map(award => Number(award.playerID));
    const thresholdPlayer = [...new Set(awardedIDs)].map(id => players.find(player => Number(player.id) === id))
        .find(player => player && Number(player.gloryPoints) >= target)
        ?? playerOrder.map(id => players.find(player => Number(player.id) === id))
            .find(player => player && Number(player.gloryPoints) >= target);
    let type = "";
    let winnerID = null;
    if (thresholdPlayer) {
        type = "glory_threshold";
        winnerID = Number(thresholdPlayer.id);
    } else {
        const policeCount = (activeGameState.territoriesState ?? []).filter(territory =>
            Number(territory.owner) === -1 || Number(territory.owner) === -2).length;
        if (policeCount !== 0) return;
        const ranked = playerOrder.map((id, order) => ({
            player: players.find(player => Number(player.id) === id), order
        })).filter(item => item.player).sort((a, b) =>
            (Number(b.player.gloryPoints) || 0) - (Number(a.player.gloryPoints) || 0) || a.order - b.order);
        if (!ranked.length) return;
        type = "police_eliminated";
        winnerID = Number(ranked[0].player.id);
    }
    const claimKey = `${roomID}:${type}:${winnerID}`;
    if (pendingVictoryClaims.has(claimKey)) return;
    if (sendtoServer("claimGameVictory", { roomID, type, winnerID })) pendingVictoryClaims.add(claimKey);
}

export function handleGameVictoryClaimResult(input) {
    if (input?.ok || !input?.roomID) return;
    const prefix = `${Number(input.roomID)}:`;
    for (const key of pendingVictoryClaims) if (key.startsWith(prefix)) pendingVictoryClaims.delete(key);
    if (input.reason === "gloryThreshold") queueMicrotask(() => maybeClaimGameVictory());
}

export function applyPoliceUpdate(info) {
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    const changedTerritories = info.territories ?? info.roomState?.territoriesState ?? [];
    const changedPlayers = info.players ?? info.roomState?.playersState ?? [];
    const applyEntityUpdate = (current, update) => {
        if (update.changes) {
            Object.assign(current, update.changes);
            for (const key of update.unset ?? []) delete current[key];
        } else Object.assign(current, update);
    };
    for (const updated of changedTerritories) {
        const current = activeTerritoriesState?.find(item => Number(item.id) === Number(updated.id));
        if (current) applyEntityUpdate(current, updated);
    }
    for (const updated of changedPlayers) {
        const current = activeGameState.playersState?.find(item => Number(item.id) === Number(updated.id));
        if (current) applyEntityUpdate(current, updated);
    }
    myPlayerInfo = activeGameState.playersState?.find(p => Number(p.id) === Number(myPlayerInfo?.id)) ?? myPlayerInfo;
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    if (info.policeLevel !== undefined) activeGameState.gameState.policeLevel = info.policeLevel;
    if (info.gameResult !== undefined) activeGameState.gameState.gameResult = info.gameResult;
    if (info.gloryWinner !== undefined) activeGameState.gameState.gloryWinner = info.gloryWinner;
    drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
    updateGameStatusText();
    maybeClaimGameVictory();
    const raidReport = info.raidReport ?? info.report?.find(event => event.territoryID !== undefined || event.error) ?? null;
    const prisonEvents = info.prisonEvents ?? raidReport?.prisonEvents ?? [];
    if (prisonEvents.length) showPrisonNotice(prisonEvents);
    if (info.policeTension) showPoliceTensionReport({
        ...info.policeTension,
        raid: raidReport,
        currentLevel: Number(info.policeLevel ?? info.roomState?.gameState?.policeLevel ?? 0)
    });
}

let underPhasa = 1; //1 - источник/sourse, 2 - цель/targed
let battleMapChoice = null;
let doubleAttackDraft = null;
let prisonReleaseChoice = null;
let initialSetupVisible = false;
let initialSetupPromptKey = null;
let wageLossSelection = null;

export function beginWageLossSelection(info) {
    if (!info || !activeGameState) return;
    const playerID = Number(info.playerID);
    const localIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (!Number.isFinite(playerID) || Number(myPlayerInfo?.id) !== playerID || !localIDs.has(playerID)) {
        console.info("[WAGE LOSS] Выбор не активирован для этого клиента", { playerID, localPlayerID: myPlayerInfo?.id, localIDs: [...localIDs] });
        return;
    }
    wageLossSelection = { roomID: Number(info.roomID ?? activeGameState.roomID ?? activeGameState.id), remaining: Number(info.remaining) || 0,
        playerID, lastTerritoryID: info.lastTerritoryID == null ? null : Number(info.lastTerritoryID) };
    console.info("[WAGE LOSS] Режим снятия активирован", wageLossSelection);
    document.getElementById("balanceOverlay")?.remove();
    document.getElementById("balanceWindow")?.remove();
    const owned = (activeGameState.territoriesState ?? []).filter(t => Number(t.owner) === wageLossSelection.playerID
        && Number(t.bandits) > 0);
    const maximumBandits = Math.max(0, ...owned.map(t => Number(t.bandits) || 0));
    const maximumTerritories = owned.filter(t => Number(t.bandits) === maximumBandits);
    const available = maximumTerritories.length > 1
        && maximumTerritories.some(t => Number(t.id) !== Number(wageLossSelection.lastTerritoryID))
        ? maximumTerritories.filter(t => Number(t.id) !== Number(wageLossSelection.lastTerritoryID))
        : maximumTerritories;
    const targets = available.map(t => Number(t.id));
    showWageLossTargets(targets, wageLossSelection.remaining, wageLossSelection.playerID);
}

export function applyWageLossUpdate(info) {
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(info.territory?.id ?? info.territoryID));
    if (territory && info.territory) Object.assign(territory, info.territory);
    const player = activeGameState.playersState?.find(item => Number(item.id) === Number(info.playerID));
    if (player && info.playerBalance) player.balance = info.playerBalance;
    if (info.complete) {
        wageLossSelection = null;
        delete activeGameState.gameState.pendingWageLoss;
        clearAllTerrTarget();
    } else if (wageLossSelection && Number(info.playerID) === wageLossSelection.playerID) {
        wageLossSelection.remaining = Number(info.remaining) || 0;
        wageLossSelection.lastTerritoryID = info.lastTerritoryID == null ? wageLossSelection.lastTerritoryID : Number(info.lastTerritoryID);
    }
    const localPlayer = activeGameState.playersState?.find(item => Number(item.id) === Number(myPlayerInfo?.id));
    if (localPlayer) { myPlayerInfo = localPlayer; updateBossPanel(localPlayer); }
    drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
    if (!info.complete && wageLossSelection && Number(info.playerID) === wageLossSelection.playerID) {
        beginWageLossSelection(wageLossSelection);
    }
}

export function beginPrisonReleaseChoice(choices) {
    prisonReleaseChoice = (choices ?? []).filter(choice => Number(choice.playerID) === Number(myPlayerInfo?.id));
    if (prisonReleaseChoice.length) showPrisonReleaseTargets(prisonReleaseChoice[0].options, myPlayerInfo.id);
}

export function actionClick() {
    //console.log("Action button clicked");
    sendtoServer("requestAction", {roomID: activeGameState.roomID, playerID: myPlayerInfo.id});
    // Здесь вы можете добавить логику для кнопки "Action"
    // Например, отправить запрос на сервер или изменить состояние игры
}

export function askNextPhase() {
    //console.log("Next button clicked");
    const expectedPhase = typeof activeGameState.gameState.activePhase === "string"
        ? activeGameState.gameState.activePhase
        : activeGameState.gameSettings.phaseOrder[activeGameState.gameState.activePhase];
    sendtoServer("requestNextPhase", {roomID: activeGameState.roomID, playerID: myPlayerInfo.id, expectedPhase});
    // Здесь вы можете добавить логику для кнопки "Next"
    // Например, отправить запрос на сервер или изменить состояние игры

}

export function adminEditGame(request) {
    if (!activeGameState) return false;
    const adminPlayerID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.adminPlayerID);
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === adminPlayerID);
    if (!adminAccount) return false;
    return sendtoServer("adminEditGame", { ...request, roomID: activeGameState.roomID }, adminPlayerID);
}

export function adminReplaceQuest(targetPlayerID, slot, questId = null) {
    if (!activeGameState) return false;
    const adminPlayerID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.adminPlayerID);
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === adminPlayerID);
    if (!adminAccount) return false;
    return sendtoServer("adminReplaceQuest", { roomID: activeGameState.roomID, targetPlayerID: Number(targetPlayerID), slot: Number(slot), questId }, adminPlayerID);
}

export function chooseDoubleAttackGlory(battleID, share) {
    if (!activeGameState || !myPlayerInfo) return;
    sendtoServer("chooseDoubleAttackGlory", {
        roomID: activeGameState.roomID, battleID, share, playerID: myPlayerInfo.id
    }, myPlayerInfo.id);
}


export function gotNextPhase(gotNextPhaseInfo){
    console.log("[ FUNC ] gotNextPhase(gotNextPhaseInfo)", gotNextPhaseInfo);
    activeGameState.gameState.activePhase = gotNextPhaseInfo.activePhase;
    activeGameState.gameState.activePlayer = gotNextPhaseInfo.activePlayer;
    selectLocalActor(gotNextPhaseInfo.activePlayer);
    if (gotNextPhaseInfo.policeLevel !== undefined) activeGameState.gameState.policeLevel = gotNextPhaseInfo.policeLevel;
    underPhasa = 1;
    if (gotNextPhaseInfo.wageLoss) beginWageLossSelection(gotNextPhaseInfo.wageLoss);
    if (gotNextPhaseInfo.activePhase === "balance" && !gotNextPhaseInfo.wageLoss
        && Number(gotNextPhaseInfo.activePlayer) === Number(myPlayerInfo?.id) && gotNextPhaseInfo.balance) {
        updateMoney(gotNextPhaseInfo.balance);
        sendtoServer("requestNextPhase", { roomID: activeGameState.roomID, playerID: myPlayerInfo.id, expectedPhase: "balance" });
    }
    updateGameStatusText();
}





export function updateRoomState(newRoomState, awardOrder = []) {
    //console.log("[ FUNC ] updateRoomState");
    //console.log(requestData);
    // check if right room
    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    if (!activeRoom || Number(activeRoom.id)!==Number(newRoomState.id ?? newRoomState.roomID)) { console.log("[ERROR] Wrong RoomID"); return };
    //console.log(newRoomState);
    activeTerritoriesState = newRoomState.territoriesState;
    activeGameState=newRoomState;
    if (newRoomState.adminQuestCatalog) activeGameState.adminQuestCatalog = newRoomState.adminQuestCatalog;
    localStorage.setItem("activeRoom", JSON.stringify({ ...activeRoom,
        name: newRoomState.roomName ?? activeRoom.name, map: newRoomState.roomMap ?? activeRoom.map,
        maxPlayers: newRoomState.maxPlayers ?? activeRoom.maxPlayers,
        hasPassword: newRoomState.hasPassword ?? activeRoom.hasPassword }));
    if (Object.hasOwn(newRoomState, "adminPlayerID")) {
        updateRoomAdminState(newRoomState.roomID ?? newRoomState.id, newRoomState.adminPlayerID,
            newRoomState.gameSettings, newRoomState.playersState, newRoomState.gameState, newRoomState.nextGameConfig, newRoomState.roomMembers);
    }
    updateRoomPhaseUndo(newRoomState.activeTurn?.phaseUndo ?? null);
    hireArchive = newRoomState.activeTurn?.hire ?? [];
    drawRoomState(newRoomState.territoriesState, newRoomState.playersState);

    const localIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    myPlayerInfo =  newRoomState.playersState.find(p => Number(p.id) === Number(newRoomState.gameState.activePlayer)
        && localIDs.has(Number(p.id)))
        ?? newRoomState.playersState.find(p => Number(p.id) === Number(JSON.parse(localStorage.getItem("activePlayer")))
            && localIDs.has(Number(p.id)))
        ?? newRoomState.playersState.find(p => localIDs.has(Number(p.id)));
    if (myPlayerInfo) {
        localStorage.setItem("activePlayer", JSON.stringify(myPlayerInfo.id));
        updateDeviceTopBar(myPlayerInfo.id);
        window.dispatchEvent(new CustomEvent("device-active-account-changed", { detail: { playerID: Number(myPlayerInfo.id) } }));
    }
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    if (newRoomState.gameState?.pendingDoubleAttackGlory
        && (!newRoomState.activeBattle || newRoomState.activeBattle.status === "complete")) {
        const pending = newRoomState.gameState.pendingDoubleAttackGlory;
        showDoubleAttackGloryChoice({ id: pending.battleID, status: "complete", glorySharePending: pending }, myPlayerInfo?.id);
    }
    if (myPlayerInfo && newRoomState.gameState?.pendingPrisonRelease?.length) {
        beginPrisonReleaseChoice(newRoomState.gameState.pendingPrisonRelease);
    }

    updateGameStatusText();
    updateInitialSetupView();
    if (newRoomState.gameState?.activePhase === "setup" || newRoomState.gameState?.activePhase === "lobby") {
        for (const key of pendingVictoryClaims) if (key.startsWith(`${roomIDForState(newRoomState)}:`)) pendingVictoryClaims.delete(key);
    }
    maybeClaimGameVictory(awardOrder);
    if (newRoomState.gameState?.pendingWageLoss) beginWageLossSelection(newRoomState.gameState.pendingWageLoss);
    else if (wageLossSelection && (
        wageLossSelection.roomID !== roomIDForState(newRoomState)
        || resolvedActivePhase() !== "balance"
        || Number(newRoomState.gameState?.activePlayer) !== wageLossSelection.playerID
    )) {
        wageLossSelection = null;
        clearAllTerrTarget();
    }

}

window.addEventListener("room-settings-updated", event => {
    const update = event.detail;
    if (!activeGameState || Number(activeGameState.roomID) !== Number(update?.room?.id)) return;
    activeGameState.gameSettings = update.gameSettings;
    if (Array.isArray(update.playersState)) activeGameState.playersState = update.playersState;
    activeGameState.roomName = update.room.name;
    activeGameState.roomMap = update.room.map;
    updateRoomAdminState(update.room.id, update.room.adminPlayerID, update.gameSettings,
        activeGameState.playersState, activeGameState.gameState, update.nextGameConfig, update.roomMembers);
    drawRoomState(activeTerritoriesState ?? activeGameState.territoriesState, activeGameState.playersState);
});

export function applyRoomDelta(info) {
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    const patchEntities = (collection, patches) => {
        for (const patch of patches ?? []) {
            const current = collection?.find(item => Number(item.id) === Number(patch.id));
            if (!current) continue;
            Object.assign(current, patch.changes ?? {});
            for (const key of patch.unset ?? []) delete current[key];
        }
    };
    const gameStateDelta = info.roomDelta?.gameState;
    if (gameStateDelta) {
        Object.assign(activeGameState.gameState, gameStateDelta.changes ?? {});
        for (const key of gameStateDelta.unset ?? []) delete activeGameState.gameState[key];
    }
    patchEntities(activeGameState.playersState, info.roomDelta?.players);
    patchEntities(activeTerritoriesState, info.roomDelta?.territories);
    if (info.balance) {
        const balancePlayer = activeGameState.playersState?.find(item => Number(item.id) === Number(info.activePlayer));
        if (balancePlayer) balancePlayer.balance = info.balance;
    }
    activeGameState.territoriesState = activeTerritoriesState;
    activeGameState.gameState.activePhase = info.activePhase;
    activeGameState.gameState.activePlayer = info.activePlayer;
    activeGameState.gameState.policeLevel = info.policeLevel;
    if (info.wageLoss) activeGameState.gameState.pendingWageLoss = info.wageLoss;
    else delete activeGameState.gameState.pendingWageLoss;
    activeGameState.activeTurn = info.roomDelta?.activeTurn ?? activeGameState.activeTurn;
    hireArchive = activeGameState.activeTurn?.hire ?? [];
    selectLocalActor(info.activePlayer);
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    updateRoomPhaseUndo(activeGameState.activeTurn?.phaseUndo ?? null);
    drawRoomState(activeTerritoriesState, activeGameState.playersState);
    updateInitialSetupView();
    updateGameStatusText();
    maybeClaimGameVictory();
}

function roomIDForState(state) { return Number(state.roomID ?? state.id); }

function updateInitialSetupView() {
    const setup = activeGameState?.gameState?.setup;
    if (!setup || setup.stage === "complete") {
        if (initialSetupVisible) clearAllTerrTarget();
        if (initialSetupPromptKey !== null) closeInitialSetupPrompt();
        initialSetupVisible = false;
        initialSetupPromptKey = null;
        return;
    }
    initialSetupVisible = true;
    const playerID = Number(setup.activePlayer);
    const player = activeGameState.playersState.find(item => Number(item.id) === playerID);
    let promptMessage = "";
    let progress = "";
    if (setup.stage === "territories") {
        promptMessage = "Выберите свою стартовую территорию.";
    } else if (setup.stage === "bandits") {
        const remaining = Number(setup.remainingBandits?.[playerID]) || 0;
        const total = Number(setup.initialBandits) || 0;
        const nextBandit = Math.min(total, total - remaining + 1);
        promptMessage = `Поставьте бандита ${nextBandit} из ${total}.`;
        progress = ` · ${Math.max(0, nextBandit - 1)}/${total} бандитов уже на карте`;
    } else if (setup.stage === "generals") {
        promptMessage = "Поставьте генерала на одну из подсвеченных территорий.";
    } else if (setup.stage === "bosses") {
        promptMessage = "Поставьте босса на одну из подсвеченных территорий.";
    }
    const departmentRolls = (setup.departmentRolls ?? []).map(roll => `${roll.districtRoll}+${roll.territoryRoll}→${roll.territoryID}`).join(", ");
    const startingRolls = (setup.startingRolls ?? []).map(roll => `${roll.districtRoll}+${roll.territoryRoll}→${roll.territoryID}`).join(", ");
    const rollText = [departmentRolls && `департаменты ${departmentRolls}`, startingRolls && `стартовые территории ${startingRolls}`].filter(Boolean).join("; ");
    const playerName = player?.name ?? `Игрок ${playerID}`;
    const isLocalPlayerTurn = getDeviceAccounts().some(account => Number(account.playerID) === playerID);
    updateGameStatusText(`Расстановка · ${isLocalPlayerTurn ? `${playerName}: ${promptMessage}${progress}` : `ходит ${playerName}`}${rollText ? ` · ${rollText}` : ""}`);
    const placementTargets = (setup.targets ?? []).map(Number).filter(Number.isFinite);
    const highlightedTargets = placementTargets.filter(territoryID => {
        const territory = activeGameState.territoriesState?.find(item => Number(item.id) === territoryID);
        if (!territory) return false;
        return setup.stage === "bandits" || setup.stage === "territories"
            ? Number(territory.owner) === 0
            : Number(territory.owner) === playerID;
    });
    showInitialSetupTargets(highlightedTargets, playerID);
    if (!isLocalPlayerTurn) {
        if (initialSetupPromptKey !== null || document.getElementById("initialSetupPromptWindow")) closeInitialSetupPrompt();
        initialSetupPromptKey = null;
        return;
    }
    const promptKey = `${activeGameState.roomID}:${setup.stage}:${playerID}:${setup.remainingBandits?.[playerID] ?? ""}`;
    if (promptKey !== initialSetupPromptKey || !document.getElementById("initialSetupPromptWindow")) {
        initialSetupPromptKey = promptKey;
        showInitialSetupPrompt({ playerName, message: promptMessage });
    }
}

export function applyInitialSetupDelta(info) {
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    if (info.gameState) {
        activeGameState.gameState ??= {};
        const { setup, ...gameStateChanges } = info.gameState;
        Object.assign(activeGameState.gameState, gameStateChanges);
        if (setup === null) delete activeGameState.gameState.setup;
        else if (setup) activeGameState.gameState.setup = { ...(activeGameState.gameState.setup ?? {}), ...setup };
    }
    if (info.activeTurn) activeGameState.activeTurn = info.activeTurn;
    for (const updated of info.players ?? []) {
        const player = activeGameState.playersState?.find(item => Number(item.id) === Number(updated.id));
        if (player) Object.assign(player, updated);
    }
    if (info.territory) {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(info.territory.id));
        if (territory) Object.assign(territory, info.territory);
    }
    if (info.gameState?.activePlayer !== undefined) selectLocalActor(info.gameState.activePlayer);
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    updateRoomPhaseUndo(activeGameState.activeTurn?.phaseUndo ?? null);
    drawRoomState(activeTerritoriesState, activeGameState.playersState);
    updateInitialSetupView();
    if (info.gameState?.setup === null) maybeClaimGameVictory();
}

function selectLocalActor(playerID) {
    const deviceIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (!deviceIDs.has(Number(playerID))) return;
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID));
    if (!player) return;
    myPlayerInfo = player;
    localStorage.setItem("activePlayer", JSON.stringify(player.id));
    updateBossPanel(myPlayerInfo);
    updateDeviceTopBar(player.id);
    window.dispatchEvent(new CustomEvent("device-active-account-changed", { detail: { playerID: Number(player.id) } }));
}

function resolvedActivePlayerID() {
    const raw = Number(activeGameState?.gameState?.activePlayer);
    if (!Number.isFinite(raw)) return null;
    if ((activeGameState?.playersState ?? []).some(player => Number(player.id) === raw)) return raw;
    const order = activeGameState?.gameSettings?.playerOrder ?? [];
    return Number.isInteger(raw) && raw >= 1 && raw <= order.length ? Number(order[raw - 1]) : raw;
}

function resolvedActivePhase() {
    const phase = activeGameState?.gameState?.activePhase;
    if (typeof phase === "string") return phase;
    const order = activeGameState?.gameSettings?.phaseOrder ?? [];
    return Number.isInteger(Number(phase)) ? order[Number(phase)] ?? null : null;
}

export function territoryOnClick(terrID) {
    if (wageLossSelection) {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(terrID));
        const owned = (activeTerritoriesState ?? []).filter(item => Number(item.owner) === wageLossSelection.playerID && Number(item.bandits) > 0);
        const maximumBandits = Math.max(0, ...owned.map(item => Number(item.bandits) || 0));
        const maximumTerritories = owned.filter(item => Number(item.bandits) === maximumBandits);
        const available = maximumTerritories.length > 1
            && maximumTerritories.some(item => Number(item.id) !== Number(wageLossSelection.lastTerritoryID))
            ? maximumTerritories.filter(item => Number(item.id) !== Number(wageLossSelection.lastTerritoryID))
            : maximumTerritories;
        if (!territory || !available.some(item => Number(item.id) === Number(territory.id))) {
            return showMapSelectionHint("Выберите подсвеченную территорию с наибольшим числом бандитов.");
        }
        const request = { roomID: wageLossSelection.roomID, territoryID: Number(terrID), bandits: 1 };
        const sent = sendtoServer("chooseWageLoss", request, wageLossSelection.playerID);
        console.info("[WAGE LOSS] Отправлен выбор снятия", { request, sent });
        if (!sent) showMapSelectionHint("Нет WebSocket-соединения для активного игрока.");
        return;
    }
    if (doubleAttackDraft) {
        const id = Number(terrID);
        if (!doubleAttackDraft.options.includes(id)) return showMapSelectionHint("Выберите одну из подсвеченных территорий союзника.");
        const territory = activeTerritoriesState.find(item => Number(item.id) === id);
        if ((Number(territory?.bandits) || 0) < 1) return alert("На исходной территории должен оставаться хотя бы один бандит.");
        const player = activeGameState.playersState.find(item => Number(item.id) === Number(territory?.owner));
        const generalIndexes = (player?.generals ?? []).map((g, index) => Number(g.pos) === id ? index : -1).filter(index => index >= 0);
        const hasBoss = Number(player?.boss?.pos) === id;
        const draft = doubleAttackDraft;
        const organizerPlayer = activeGameState.playersState.find(item => Number(item.id) === Number(draft.organizerID));
        closeMapSelectionHint();
        clearAllTerrTarget();
        showDoubleAttackOfferComposer({ title: "Ваш состав для двойной атаки",
            maxBandits: Number(territory?.bandits) || 0, hasBoss, generalIndexes,
            sourcePlayerID: Number(territory?.owner), sourceTerritoryID: id,
            initialForce: {},
            otherForce: { playerID: draft.organizerID, territoryID: draft.organizer.fromTerrID,
                force: draft.organizer, role: `${organizerPlayer?.name || "Организатор"} отправляет` },
            onSubmit: offer => {
                doubleAttackDraft = null; clearAllTerrTarget();
                sendtoServer("requestDoubleAttack", { roomID: activeGameState.roomID, fromTerrID: draft.organizer.fromTerrID,
                    toTerrID: draft.organizer.toTerrID, organizer: draft.organizer, helperTerrID: id, offer }, draft.organizerID);
            }, onCancel: () => { doubleAttackDraft = null; clearAllTerrTarget(); }
        });
        return;
    }
    if (prisonReleaseChoice?.length) {
        const choice = prisonReleaseChoice[0];
        const territoryID = Number(terrID);
        if (!choice.options.map(Number).includes(territoryID)) return alert("Выберите одну из подсвеченных территорий.");
        sendtoServer("choosePrisonRelease", { roomID: activeGameState.roomID, raidID: choice.raidID,
            kind: choice.kind, generalId: choice.generalId, territoryID, playerID: choice.playerID }, choice.playerID);
        prisonReleaseChoice = null;
        clearAllTerrTarget();
        return;
    }
    if (battleMapChoice) {
        if (battleMapChoice.pending) return;
        const territoryID = Number(terrID);
        if (!battleMapChoice.options.includes(territoryID)) {
            alert("Выберите одну из подсвеченных территорий.");
            return;
        }

        const { battle, kind } = battleMapChoice;
        battleMapChoice.pending = true;
        clearAllTerrTarget();
        if (kind === "boss") chooseBossRetreat(battle, territoryID, battleMapChoice.playerID);
        else chooseBattleRetreat(battle, territoryID, battleMapChoice.playerID);
        return;
    }
    if (!activeGameState?.gameState || !myPlayerInfo) return;
    const setup = activeGameState.gameState.setup;
    if (setup && setup.stage !== "complete") {
        if (Number(setup.activePlayer) !== Number(myPlayerInfo.id)) return alert("Сейчас расставляет другой игрок.");
        if (!(setup.targets ?? []).map(Number).includes(Number(terrID))) return alert("Выберите одну из подсвеченных территорий.");
        sendtoServer("setupPlacement", { roomID: activeGameState.roomID, territoryID: Number(terrID), playerID: myPlayerInfo.id }, myPlayerInfo.id);
        return;
    }
    const activePlayerID = resolvedActivePlayerID();
    const selectedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    const activePlayerInfo = activeGameState.playersState.find(player => Number(player.id) === activePlayerID);
    if (activePlayerInfo && Number(activePlayerInfo.id) === selectedPlayerID) myPlayerInfo = activePlayerInfo;
    if (activePlayerID !== selectedPlayerID) {
        underPhasa = 1;
        clearAllTerrTarget();
        return alert("Сейчас не ваш ход.");
    }
    switch (resolvedActivePhase()) {
        case "balance":  {return;}
        case "move":     {return     terrClick_PhaseMove  (terrID);}
        case "attack":   {return     terrClick_PhaseAttack  (terrID);}
        case "police":   {return;}
        case "hire":     {return     terrClick_PhaseHire  (terrID);}
        default: console.log("[ ERR ] random click, phase");
    };
};





/*
============================================================
=========================  BALANCE  ========================
============================================================
*/

export function updateMoney(gotMoneyInfo){
    console.log("[ FUNC ] updateMoney(gotMoneyInfo)", gotMoneyInfo);
    /*  dataToSend.balance = {
            playerMoney: playerMoney,
            playerMoneyNextMove: playerMoneyNextMove,
            playerTerritories: playerTerritories,
            playerMonopoly: playerMonopoly,
            playerBandits: playerBandits,
            playerGenerals: playerGenerals,
            territoriesPrice: 50,
            monopolyPrice: 100,
            generalsPrice: -40,
            banditsPrice: -20,
        }
    */
    //console.log(myPlayerInfo);
    myPlayerInfo.balance = gotMoneyInfo;
    //console.log(myPlayerInfo);
    updateBossPanel(myPlayerInfo);
    showBalanceWindow(gotMoneyInfo);
}


/*
============================================================
==========================  MOVE  ==========================
============================================================
*/

function terrClick_PhaseMove(terrID){
    let activePhase = activeGameState.gameState.activePhase;
    //console.log("Phase Move: ", activePhase, " underPhasa: ",underPhasa);
    switch (underPhasa) {
        case 1:     {return terrClick_PhaseMove_source(terrID);}
        case 2:     {return terrClick_PhaseMove_target(terrID);}
        default: console.log("[ERR], phase: ", activePhase, " underPhasa: ",underPhasa);
    };
}

function terrClick_PhaseMove_source(terrID){
        //movedBandits[terrID] = usedBand + 1;
        //console.log(movedBandits);

    //const moved = movedBandits.territories.find(item => item.id === terrID);
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(terrID));
    if (!territory) return;

    if(Number(territory.owner)!==Number(myPlayerInfo.id)) {return alert("Wrong territory"); }
    if ((Number(territory.bandits) || 0) < 1) return alert("На исходной территории должен оставаться хотя бы один бандит.");
    moveInfo = {
        fromTerrID: terrID,
        terrOwner: territory.owner
    };


    //bandits
    moveInfo.totalBandits = Math.max(0, Number(territory.bandits) || 0);
    moveInfo.activeBandits = Math.max(0, Math.min(Number(territory.activeBandits) || 0, moveInfo.totalBandits - 1));

    //boss

    moveInfo.activeBoss=myPlayerInfo.boss.active;
    if (Number(myPlayerInfo.boss.pos)!==Number(terrID)) {
        moveInfo.activeBoss=false
    };


    //general
    const general = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
    moveInfo.activeGeneral = general?.active === true;
    const hasBossAtSource = Number(myPlayerInfo.boss?.pos) === Number(terrID);
    const generalsAtSource = myPlayerInfo.generals.filter(g => Number(g.pos) === Number(terrID));
    moveInfo.abandonBoss = hasBossAtSource;
    moveInfo.abandonGeneral = generalsAtSource.length === 1;
    moveInfo.canAbandonTerritory = moveInfo.totalBandits === 1
        && Number(territory.activeBandits) > 0
        && (!hasBossAtSource || myPlayerInfo.boss.active === true)
        && generalsAtSource.length <= 1 && generalsAtSource.every(g => g.active === true);


    //if (terrInfo.terrOwner!==myPlayerInfo.id) {alert("Wrong territory ("+terrID+")"); return}
    if (moveInfo.canAbandonTerritory) {
        const availableTargets = showMoveTerrTarget(moveInfo);
        if (!availableTargets?.length) return alert("У этой территории нет доступных соседних территорий для перемещения.");
        showAbandonTerritoryWindow(moveInfo, () => {
            moveInfo.abandonTerritory = true;
            underPhasa = 2;
        }, () => {
            underPhasa = 2;
        }, () => {
            clearAllTerrTarget();
            underPhasa = 1;
        });
    } else if ((moveInfo.activeBandits > 0) || (moveInfo.activeGeneral) || (moveInfo.activeBoss)) {
        const availableTargets = showMoveTerrTarget(moveInfo);
        if (!availableTargets?.length) return alert("У этой территории нет доступных соседних территорий для перемещения.");
        underPhasa=2;
    } else {
        console.log(moveInfo.activeBandits)
        alert("Nobody can move");
    }
};

function terrClick_PhaseMove_target(terrID){
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(moveInfo.fromTerrID));
    const myNeighborTerr = (source?.neighbors ?? []).map(Number).filter(neighborID => {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === neighborID);
        return territory && Number(territory.owner) === Number(myPlayerInfo.id);
    });
    const targetID = Number(terrID);
    if (!myNeighborTerr.includes(targetID)) {
        clearAllTerrTarget();
        underPhasa=1;
    } else if (moveInfo.abandonTerritory) {
        clearAllTerrTarget();
        underPhasa = 1;
        reqMoveFromTo({ fromTerrID: moveInfo.fromTerrID, toTerrID: targetID, bandits: 1,
            boss: Boolean(moveInfo.abandonBoss), general: Boolean(moveInfo.abandonGeneral), abandonTerritory: true });
    } else {
        //console.log(moveInfo)
        moveInfo.toTerrID = targetID;
        //general
        const targetGeneral = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
        moveInfo.activeGeneral = moveInfo.activeGeneral && !targetGeneral;


        if ((moveInfo.activeBandits > 0) || (moveInfo.activeGeneral) || (moveInfo.activeBoss)) {
            clearAllTerrTarget();
            underPhasa=1;
            showMoveWindow(moveInfo);
        } else {
            alert("Nobody can move on this terrirory____");
        }
        //console.log(moveInfo);


    }


};// конец функции

export function reqMoveFromTo(gotMoveInfo){ // called from GameScreen - modal Window
    /*
    let moveInfo ={
            fromTerrID:
            toTerrID:
            bandits:
            boss :
            general :
        }
    */
    //console.log(activeGameState);
    moveInfo.roomID = activeGameState.roomID;
    gotMoveInfo.roomID = activeGameState.roomID;
    //console.log(gotMoveInfo);
    gotMoveInfo.playerID = myPlayerInfo.id;
    sendtoServer("requestMove", gotMoveInfo, myPlayerInfo.id);
    //send on server Info, dass ich etwas verschiebe

}



export function upd_moveBoss(moveInfo) {
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(moveInfo.playerID));
    if (!player) return;
    player.boss = {pos: Number(moveInfo.toTerrID), active:false};
}

export function upd_moveGeneral(moveInfo) {
    const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(moveInfo.playerID));
    const generalID = Number.isInteger(Number(moveInfo.generalIndex))
        ? Number(moveInfo.generalIndex)
        : player?.generals?.findIndex(g => Number(g.pos) === Number(moveInfo.fromTerrID));
    const general = player?.generals?.[generalID];
    if (!general || generalID < 0) return;
    general.pos = Number(moveInfo.toTerrID);
    general.active = false;
    if (Number(myPlayerInfo?.id) === Number(player.id)) myPlayerInfo.generals = player.generals;
}

export function upd_moveBandits(moveInfo) {
    const territories = activeGameState?.territoriesState;
    const from = territories?.find(t => Number(t.id) === Number(moveInfo.fromTerrID));
    const to = territories?.find(t => Number(t.id) === Number(moveInfo.toTerrID));
    if (!from || !to) return;
    from.bandits = Math.max(0, (Number(from.bandits) || 0) - (Number(moveInfo.bandits) || 0));
    from.activeBandits = Math.max(0, (Number(from.activeBandits) || 0) - (Number(moveInfo.bandits) || 0));
    to.bandits = (Number(to.bandits) || 0) + (Number(moveInfo.bandits) || 0);
    if (Number(moveInfo.abandonedTerrID) === Number(from.id)) {
        from.owner = 0;
        from.bandits = 0;
        from.activeBandits = 0;
    }

}




/*
============================================================
=========================  ATTACK  =========================
============================================================
*/

function terrClick_PhaseAttack(terrID){
    let activePhase = activeGameState.gameState.activePhase;
    //console.log("Phase Move: ", activePhase, " underPhasa: ",underPhasa);
    switch (underPhasa) {
        case 1:     {return terrClick_PhaseAttack_source(terrID);}
        case 2:     {return terrClick_PhaseAttack_target(terrID);}
        default: console.log("[ERR], phase: ", activePhase, " underPhasa: ",underPhasa);
    };

};

export function terrClick_PhaseAttack_source(terrID){
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(terrID));
    if (!territory) return;

    if(Number(territory.owner)!==Number(myPlayerInfo.id)) {return alert("Wrong territory"); }
    if ((Number(territory.bandits) || 0) < 1) return alert("На исходной территории должен оставаться хотя бы один бандит.");
    attackInfo = {
        fromTerrID: terrID,
        terrOwner: territory.owner
    };


    //bandits
    attackInfo.activeBandits = Math.max(0, (Number(territory.bandits) || 0) - 1);
    attackInfo.totalBandits = Number(territory.bandits) || 0;

    //boss
    if (myPlayerInfo.boss.pos===terrID) { attackInfo.activeBoss=true} else {attackInfo.activeBoss = false};

    //general
    attackInfo.generalIndex = myPlayerInfo.generals.findIndex(g => Number(g.pos) === Number(terrID));
    attackInfo.activeGeneral = attackInfo.generalIndex >= 0;
    attackInfo.sourceGeneralCount = myPlayerInfo.generals.filter(g => Number(g.pos) === Number(terrID)).length;


    //console.log(attackInfo);
    //if (gotAttackInfo.terrOwner!==myPlayerInfo.id) {alert("Wrong territory ("+terrID+")"); return}
    if (attackInfo.totalBandits < 1) {
        alert("На исходной территории должен оставаться хотя бы один бандит.");
    } else if (attackInfo.totalBandits > 0 || attackInfo.activeGeneral || attackInfo.activeBoss) {
        const availableTargets = showAttackTerrTarget(attackInfo);
        if (!availableTargets?.length) return alert("У этой территории нет доступных соседних целей для атаки.");
        underPhasa=2;
    } else {
        //console.log(attackInfo.activeBandits)
        alert("Nobody can attack");
    }
}

export function terrClick_PhaseAttack_target(terrID){
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(attackInfo.fromTerrID));
    const myNeighborTerr = (source?.neighbors ?? []).map(Number).filter(neighborID => {
        const state = activeTerritoriesState?.find(item => Number(item.id) === neighborID);
        return state && Number(state.owner) !== Number(myPlayerInfo.id);
    });
    const targetID = Number(terrID);
    if (!myNeighborTerr.includes(targetID)) {
        clearAllTerrTarget();
        underPhasa=1;
    } else {
        attackInfo.activeBandits = Math.max(0, (Number(activeTerritoriesState.find(item => Number(item.id) === Number(attackInfo.fromTerrID))?.bandits) || 0) - 1);
        //console.log(moveInfo)
        attackInfo.toTerrID = targetID;
        attackInfo.captureEmpty = Number(activeTerritoriesState.find(item => Number(item.id) === targetID)?.owner) === 0;
        //general
        const targetGeneral = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
        attackInfo.activeGeneral = attackInfo.activeGeneral && !targetGeneral;


        if (attackInfo.totalBandits > 0 || attackInfo.activeGeneral || attackInfo.activeBoss) {
            clearAllTerrTarget();
            underPhasa=1;
            showAttackWindow(attackInfo);
        } else {
            alert("Nobody can move on this terrirory____");
        }
        //console.log(attackInfo);
    }

}

export function reqAttackFromTo(gotAttackInfo, actorID = myPlayerInfo?.id){ // called from GameScreen - modal Window
    /*
    let attackInfo ={
            fromTerrID:
            toTerrID:
            bandits:
            boss :
            general :
        }
    */
    //console.log(activeGameState);
    attackInfo.roomID = activeGameState.roomID;
    gotAttackInfo.roomID = activeGameState.roomID;
    //console.log(gotAttackInfo);
    gotAttackInfo.playerID = Number(actorID);
    sendtoServer("requestAttack", gotAttackInfo, Number(actorID));
    //send on server Info, dass ich etwas verschiebe

}

export function beginDoubleAttackSelection(info) {
    const mapTerritory = activeMapData?.territories?.find(item => Number(item.id) === Number(info.toTerrID));
    const options = (mapTerritory?.neighbors ?? []).map(Number).filter(id => {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === id);
        const owner = Number(territory?.owner);
        if (!(owner > 0) || owner === Number(myPlayerInfo?.id) || owner === Number(activeTerritoriesState.find(t => Number(t.id) === Number(info.toTerrID))?.owner)) return false;
        const player = activeGameState.playersState.find(item => Number(item.id) === owner);
        return (Number(territory.bandits) || 0) + Number(Number(player?.boss?.pos) === id)
            + (player?.generals ?? []).filter(g => Number(g.pos) === id).length > 1;
    });
    if (!options.length) return alert("Нет соседней территории союзника с войсками для двойной атаки.");
    doubleAttackDraft = { organizer: { ...info }, organizerID: Number(myPlayerInfo.id), options };
    showDoubleAttackTargets(options);
    showMapSelectionHint("Выберите соседнюю территорию союзника, откуда он отправит отряд.");
}

export function respondDoubleAttack(roomID, negotiationID, action, offer = null, actorID = myPlayerInfo?.id) {
    sendtoServer("respondDoubleAttack", { roomID, negotiationID, action, ...(offer ? { offer } : {}) }, Number(actorID));
}

export function handleDoubleAttackEvent(info, actorID = myPlayerInfo?.id) {
    const actor = Number(actorID);
    if (info.event === "offer") return showDoubleAttackNegotiation(info, info.roomID, actor);
    if (info.event === "declined") return showDoubleAttackDeclined(info, actor,
        (request, playerID) => reqAttackFromTo({ ...request, playerID }, playerID),
        () => clearAllTerrTarget());
    if (info.event === "waiting") return;
    if (info.event === "error") alert(info.text || "Двойная атака не состоялась.");
}

export function requestBattleRoll(battle, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    sendtoServer("battleRoll", { roomID: battle.roomID, playerID }, playerID);
}

export function submitBattleDecision(battle, decision, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    sendtoServer("battleDefenderDecision", { roomID: battle.roomID, decision, playerID }, playerID);
}

export function requestBattleRetreat(battle, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    sendtoServer("requestBattleRetreat", { roomID: battle.roomID, playerID }, playerID);
}

export function respondBattleRetreat(battle, accept, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    sendtoServer("respondBattleRetreat", { roomID: battle.roomID, accept: Boolean(accept), playerID }, playerID);
}

export function respondBattleBackshot(battle, shoot, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    return sendtoServer("respondBattleBackshot", { roomID: battle.roomID, shoot: Boolean(shoot), playerID }, playerID);
}

export function chooseBattleRetreat(battle, territoryID, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    sendtoServer("chooseBattleRetreat", { roomID: battle.roomID, territoryID, playerID }, playerID);
}

export function chooseBossRetreat(battle, territoryID, actorID = myPlayerInfo?.id) {
    const playerID = Number(actorID);
    sendtoServer("chooseBossRetreat", { roomID: battle.roomID, territoryID, playerID }, playerID);
}

export function beginBattleMapChoice(battle, myPlayerId) {
    let choice = null;
    const localIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (myPlayerId !== null && myPlayerId !== undefined) localIDs.add(Number(myPlayerId));

    if (battle.status === "await_retreat_destination"
        && localIDs.has(Number(battle.defenderID))) {
        choice = { battle, kind: "defender", playerID: Number(battle.defenderID), options: (battle.retreatOptions ?? []).map(Number) };
    } else if (battle.status === "await_boss_retreat") {
        const pending = battle.pendingBossRetreat?.find(item => localIDs.has(Number(item.playerID)));
        if (pending) choice = { battle, kind: "boss", playerID: pending.playerID, options: (pending.options ?? []).map(Number) };
    }

    battleMapChoice = choice;
    if (choice?.options.length) {
        showBattleRetreatTargets(choice.options, choice.playerID);
        return true;
    }

    clearAllTerrTarget();
    return false;
}

export function handleBattleUpdate(battle) {
    showBattleWindow(battle, myPlayerInfo?.id);
    if (battle?.policeDefender && battle.status === "await_rolls") {
        const key = `${battle.id}:${battle.rounds?.length ?? 0}`;
        if (policeAutoRollRequests.has(key)) return;
        policeAutoRollRequests.add(key);
        const sent = sendtoServer("battleRoll", { roomID: battle.roomID }, battle.attackerID);
        if (!sent) policeAutoRollRequests.delete(key);
    }
}






/*
============================================================
==========================  HIRE  ==========================
============================================================
*/

function terrClick_PhaseHire(terrID) {
    const territoryID = Number(terrID);
    const territory = activeTerritoriesState?.find(item => Number(item.id) === territoryID);
    const activePlayerID = resolvedActivePlayerID();
    const playerInfo = activeGameState?.playersState?.find(item => Number(item.id) === activePlayerID);
    const currentHireArchive = Array.isArray(hireArchive) ? hireArchive : [];

    // Use the authoritative room player record, which is also used to draw the Boss token.
    if (!territory || !playerInfo || Number(playerInfo.id) !== Number(myPlayerInfo?.id)
        || Number(territory.owner) !== activePlayerID) return;

    const hasBossHere = Number(playerInfo.boss?.pos) === territoryID;
    const generals = Array.isArray(playerInfo.generals) ? playerInfo.generals : [];
    const hasGeneralHere = generals.some(general => Number(general.pos) === territoryID);
    const generalHiredHereThisTurn = currentHireArchive.some(hire => Number(hire?.terrID) === territoryID && hire?.general === true);
    const hasActiveGeneralHere = hasGeneralHere && !generalHiredHereThisTurn;

    if (!hasBossHere && !hasGeneralHere) { return; }

    const banditsHiredOnThisTerritory = currentHireArchive
        .filter(hire => Number(hire?.terrID) === territoryID)
        .reduce((sum, hire) => sum + (Number(hire?.bandits) || 0), 0);
    const totalHiredThisTurn = currentHireArchive.reduce((sum, hire) => sum + (Number(hire?.bandits) || 0), 0);
    const hasLessThan2Generals = generals.filter(general => general.pos !== null && general.pos !== undefined).length < 2;
    const generalAlreadyHiredThisTurn = currentHireArchive.some(hire => hire?.general === true);

    // Босс даёт лимит до 10 бандитов, существующий генерал — ещё до 5.
    const territoryBanditLimit = (hasBossHere ? 10 : 0) + (hasActiveGeneralHere ? 5 : 0);
    const remainingTerritoryLimit = territoryBanditLimit - banditsHiredOnThisTerritory;
    const remainingTurnLimit = 15 - totalHiredThisTurn;
    const remainingLimit = Math.max(0, Math.min(remainingTurnLimit, remainingTerritoryLimit));

    const hireInfo = {
        roomID: activeGameState.roomID,
        terrID: territoryID,
        playerID: activePlayerID,
        hireGeneral: hasBossHere && !hasGeneralHere && hasLessThan2Generals && !generalAlreadyHiredThisTurn,
        hireBandits: remainingLimit
    };

    if (hireInfo.hireGeneral || hireInfo.hireBandits > 0) { showHireWindow(hireInfo); }
}


export function reqHire(gotHireInfo){ // called from GameScreen - modal Window
    const playerID = Number(gotHireInfo?.playerID ?? resolvedActivePlayerID());
    if (!Number.isFinite(playerID) || playerID !== Number(myPlayerInfo?.id)) return false;
    const player = activeGameState?.playersState?.find(item => Number(item.id) === playerID);
    const prices = activeGameState?.gameSettings?.prices ?? {};
    const availableMoney = Number(player?.balance?.playerMoney ?? player?.money) || 0;
    const cost = (Math.max(0, Number(gotHireInfo?.hireBandits) || 0) * Math.abs(Number(prices.banditsPrice) || 0)
        + Number(gotHireInfo?.hireGeneral === true) * Math.abs(Number(prices.generalsPrice) || 0)) * 2;
    if (cost > availableMoney) {
        alert("Недостаточно денег для выбранного найма.");
        return false;
    }
    return sendtoServer("requestHire", { ...gotHireInfo, playerID }, playerID);
}


export function updateHire(gotHireInfo){
    if (!activeGameState || Number(activeGameState.roomID) !== Number(gotHireInfo.roomID)) return;
    if (Object.hasOwn(gotHireInfo, "phaseUndo")) {
        activeGameState.activeTurn ??= {};
        activeGameState.activeTurn.phaseUndo = gotHireInfo.phaseUndo;
        updateRoomPhaseUndo(gotHireInfo.phaseUndo);
    }
    const player = activeGameState.playersState?.find(pl => Number(pl.id) === Number(gotHireInfo.playerID));
    if (!player) return;
    player.balance = gotHireInfo.balance ?? player.balance;
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(gotHireInfo.terrID));
    const hireInfo = { terrID: Number(gotHireInfo.terrID) };
    if (gotHireInfo.hireGeneral) {
        hireInfo.general = true;
        player.generals ??= [];
        player.generals.push({ pos: Number(gotHireInfo.terrID), active: true });
    }
    if (Number(gotHireInfo.hireBandits) > 0) {
        hireInfo.bandits = Number(gotHireInfo.hireBandits);
        if (territory) {
            territory.bandits = (Number(territory.bandits) || 0) + hireInfo.bandits;
            territory.activeBandits = (Number(territory.activeBandits) || 0) + hireInfo.bandits;
        }
    }
    hireArchive.push(hireInfo);
    if (Number(myPlayerInfo?.id) === Number(player.id)) {
        myPlayerInfo = player;
        updateBossPanel(player);
    }
    if (Number(gotHireInfo.hireBandits) > 0) animation_hireBandits(gotHireInfo);
    if (gotHireInfo.hireGeneral === true) animation_hireGeneral(gotHireInfo);

}
