import {    activeMapData,
            drawRoomState, updateBossPanel, updateGameStatusText, showPoliceTensionReport,
            showBalanceWindow,
            showMoveTerrTarget , showMoveWindow,
            showAttackTerrTarget, showAttackWindow, showBattleWindow,
            showDoubleAttackOfferComposer, showDoubleAttackNegotiation,
            showDoubleAttackDeclined,
            showDoubleAttackTargets, showMapSelectionHint, closeMapSelectionHint,
            showHireWindow, animation_hireBandits, animation_hireGeneral,
            showAllTerrTarget,
            clearAllTerrTarget, showBattleRetreatTargets, showPrisonReleaseTargets, showInitialSetupTargets,
            showInitialSetupPrompt, closeInitialSetupPrompt, showWageLossTargets, showWageLossPicker,
            showPrisonNotice } from "./ui/clientGameScreen.js";

import { sendtoServer, getDeviceAccounts } from "./clientNetwork.js";
import { updateDeviceTopBar, updateRoomAdminState } from "./ui/clientShell.js";

export let activeTerritoriesState;
export let activeGameState;
export let myPlayerInfo;
//export let activeTerr;
export let moveInfo = {};
export let attackInfo = {};
export let hireArchive = [];
const pendingVictoryClaims = new Set();

export function maybeClaimGameVictory(awardOrder = []) {
    const state = activeGameState?.gameState;
    const settings = activeGameState?.gameSettings ?? {};
    if (!activeGameState || !state || state.gameResult || state.gloryWinner) return;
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
    if (info.roomState?.territoriesState) {
        activeTerritoriesState = info.roomState.territoriesState;
        activeGameState.territoriesState = info.roomState.territoriesState;
    }
    if (info.roomState?.playersState) {
        activeGameState.playersState = info.roomState.playersState;
        myPlayerInfo = info.roomState.playersState.find(p => Number(p.id) === Number(myPlayerInfo?.id)) ?? myPlayerInfo;
        if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    }
    if (info.policeLevel !== undefined) activeGameState.gameState.policeLevel = info.policeLevel;
    if (info.gameState) Object.assign(activeGameState.gameState, info.gameState);
    drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
    updateGameStatusText();
    maybeClaimGameVictory();
    const raidReport = info.report?.find(event => event.territoryID !== undefined || event.error) ?? null;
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
    if (!info || Number(info.playerID) !== Number(myPlayerInfo?.id)) return;
    wageLossSelection = { roomID: Number(activeGameState.roomID), remaining: Number(info.remaining) || 0, playerID: Number(info.playerID) };
    const targets = (activeGameState.territoriesState ?? []).filter(t => Number(t.owner) === wageLossSelection.playerID
        && Number(t.bandits) > 0).map(t => Number(t.id));
    showWageLossTargets(targets, wageLossSelection.remaining, wageLossSelection.playerID);
}

export function applyWageLossUpdate(info) {
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    if (info.territoriesState) {
        activeTerritoriesState = info.territoriesState;
        activeGameState.territoriesState = info.territoriesState;
    }
    if (info.playersState) activeGameState.playersState = info.playersState;
    if (info.gameState) Object.assign(activeGameState.gameState, info.gameState);
    if (info.complete) {
        wageLossSelection = null;
        clearAllTerrTarget();
    } else if (wageLossSelection) {
        wageLossSelection.remaining = Number(info.remaining) || 0;
        beginWageLossSelection(wageLossSelection);
    }
    const localPlayer = activeGameState.playersState?.find(item => Number(item.id) === Number(myPlayerInfo?.id));
    if (localPlayer) { myPlayerInfo = localPlayer; updateBossPanel(localPlayer); }
    drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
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
    let playerText="";
    //update Text
    if (Number(gotNextPhaseInfo.activePlayer) === Number(myPlayerInfo.id)) {
        playerText="Your turn, phase "+gotNextPhaseInfo.activePhase;

    } else {
        let playerName = activeGameState.playersState.find(p => Number(p.id) === Number(gotNextPhaseInfo.activePlayer))?.name ?? gotNextPhaseInfo.activePlayer;
        playerText="Player"+playerName+" turn, phase "+gotNextPhaseInfo.activePhase;
    }
    updateGameStatusText(playerText);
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
    if (Object.hasOwn(newRoomState, "adminPlayerID")) {
        updateRoomAdminState(newRoomState.roomID ?? newRoomState.id, newRoomState.adminPlayerID);
    }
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
    if (myPlayerInfo && newRoomState.gameState?.pendingPrisonRelease?.length) {
        beginPrisonReleaseChoice(newRoomState.gameState.pendingPrisonRelease);
    }

    let playerText="";
    //update Text
    if (Number(newRoomState.gameState.activePlayer) === Number(myPlayerInfo?.id)) {
        playerText="Your turn, phase "+newRoomState.gameState.activePhase;

    } else {
        let playerName = newRoomState.playersState.find(p => Number(p.id) === Number(newRoomState.gameState.activePlayer))?.name ?? newRoomState.gameState.activePlayer;
        playerText="Player"+playerName+" turn, phase "+newRoomState.gameState.activePhase;
    }
    updateGameStatusText(playerText);
    updateInitialSetupView();
    if (newRoomState.gameState?.activePhase === "setup" || newRoomState.gameState?.activePhase === "lobby") {
        for (const key of pendingVictoryClaims) if (key.startsWith(`${roomIDForState(newRoomState)}:`)) pendingVictoryClaims.delete(key);
    }
    maybeClaimGameVictory(awardOrder);
    if (newRoomState.gameState?.pendingWageLoss) beginWageLossSelection(newRoomState.gameState.pendingWageLoss);

}

function roomIDForState(state) { return Number(state.roomID ?? state.id); }

function updateInitialSetupView() {
    const setup = activeGameState?.gameState?.setup;
    const nextButton = document.getElementById("next-btn");
    if (nextButton) nextButton.disabled = Boolean(setup && setup.stage !== "complete");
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
    if (setup.stage === "bandits") {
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
    updateGameStatusText(`Расстановка · ${playerName}: ${promptMessage}${progress}${rollText ? ` · ${rollText}` : ""}`);
    showInitialSetupTargets(setup.targets ?? [], playerID);
    const promptKey = `${activeGameState.roomID}:${setup.stage}:${playerID}:${setup.remainingBandits?.[playerID] ?? ""}`;
    if (promptKey !== initialSetupPromptKey || !document.getElementById("initialSetupPromptWindow")) {
        initialSetupPromptKey = promptKey;
        showInitialSetupPrompt({ playerName, message: promptMessage });
    }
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
        if (!territory || Number(territory.owner) !== wageLossSelection.playerID || Number(territory.bandits) < 1) {
            return showMapSelectionHint("Кликните по своей территории с бандитами, чтобы снять их с игры.");
        }
        const max = Math.min(Number(territory.bandits), wageLossSelection.remaining);
        showWageLossPicker(max, count => sendtoServer("chooseWageLoss", {
            roomID: wageLossSelection.roomID, territoryID: Number(terrID), bandits: count
        }, wageLossSelection.playerID));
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
        closeMapSelectionHint();
        clearAllTerrTarget();
        showDoubleAttackOfferComposer({ maxBandits: Number(territory?.bandits) || 0, hasBoss, generalIndexes,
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
    const territory = activeTerritoriesState.find(item => item.id === terrID);

    if(territory.owner!==myPlayerInfo.id) {return alert("Wrong territory"); }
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
    if (myPlayerInfo.boss.pos!==terrID) {
        moveInfo.activeBoss=false
    };


    //general
    const general = myPlayerInfo.generals.find(g => g.pos === terrID);
    moveInfo.activeGeneral = general?.active === true;


    console.log(moveInfo);
    //if (terrInfo.terrOwner!==myPlayerInfo.id) {alert("Wrong territory ("+terrID+")"); return}
    if ((moveInfo.activeBandits > 0) || (moveInfo.activeGeneral) || (moveInfo.activeBoss)) {
        underPhasa=2;
        showMoveTerrTarget(moveInfo);
    } else {
        console.log(moveInfo.activeBandits)
        alert("Nobody can move");
    }
};

function terrClick_PhaseMove_target(terrID){
    let allNeighborTerrId = activeMapData.territories.find(item => item.id === moveInfo.fromTerrID).neighbors;
    let myNeighborTerr=[];

    allNeighborTerrId.forEach(neighborID => {
        if (activeTerritoriesState.find(item => item.id === neighborID).owner===myPlayerInfo.id){myNeighborTerr.push (neighborID) };
    });
    if (!myNeighborTerr.includes(terrID)) {
        clearAllTerrTarget();
        underPhasa=1;
    } else {
        //console.log(moveInfo)
        moveInfo.toTerrID = terrID;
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
    //console.log("upd_moveBoss", moveInfo);
    //console.log("activeGameState", activeGameState);
    activeGameState.playersState.find(player => player.id === moveInfo.playerID).boss = {pos: moveInfo.toTerrID, active:false};
}

export function upd_moveGeneral(moveInfo) {
    //console.log("upd_moveGeneral", moveInfo);

    const player = activeGameState.playersState.find(pl => pl.id === moveInfo.playerID);
    const generalID = player.generals.findIndex(g => Number(g.pos) === Number(moveInfo.fromTerrID));
    player.generals[generalID] = {pos:moveInfo.toTerrID, active:false};
    myPlayerInfo.generals=player.generals;
    //console.log(activeGameState)
}

export function upd_moveBandits(moveInfo) {
    //console.log(activeGameState.territoriesState);
    const from = activeGameState.territoriesState.find(t => t.id === moveInfo.fromTerrID);
    from.bandits -= moveInfo.bandits;
    from.activeBandits -= moveInfo.bandits;


    const to = activeGameState.territoriesState.find(t => t.id === moveInfo.toTerrID);
    to.bandits += moveInfo.bandits;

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
    const territory = activeTerritoriesState.find(item => item.id === terrID);

    if(territory.owner!==myPlayerInfo.id) {return alert("Wrong territory"); }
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
    } else if ((attackInfo.activeBandits > 0) || (attackInfo.activeGeneral) || (attackInfo.activeBoss)) {
        underPhasa=2;
        showAttackTerrTarget(attackInfo);
    } else {
        //console.log(attackInfo.activeBandits)
        alert("Nobody can attack");
    }
}

export function terrClick_PhaseAttack_target(terrID){
    let allNeighborTerrId = activeMapData.territories.find(item => item.id === attackInfo.fromTerrID).neighbors;
    let myNeighborTerr=[];

    allNeighborTerrId.forEach(neighborID => {
        if (activeTerritoriesState.find(item => item.id === neighborID).owner!==myPlayerInfo.id){myNeighborTerr.push (neighborID) };
    });
    if (!myNeighborTerr.includes(terrID)) {
        clearAllTerrTarget();
        underPhasa=1;
    } else {
        attackInfo.activeBandits = Math.max(0, (Number(activeTerritoriesState.find(item => item.id === attackInfo.fromTerrID).bandits) || 0) - 1);
        //console.log(moveInfo)
        attackInfo.toTerrID = terrID;
        attackInfo.captureEmpty = Number(activeTerritoriesState.find(item => Number(item.id) === Number(terrID))?.owner) === 0;
        //general
        const targetGeneral = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
        attackInfo.activeGeneral = attackInfo.activeGeneral && !targetGeneral;


        if ((attackInfo.activeBandits > 0) || (attackInfo.activeGeneral) || (attackInfo.activeBoss)) {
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
    if (!Number.isFinite(playerID) || playerID !== Number(myPlayerInfo?.id)) return;
    sendtoServer("requestHire", { ...gotHireInfo, playerID }, playerID);
}


export function updateHire(gotHireInfo){
    console.log(gotHireInfo)
    if (myPlayerInfo.id === gotHireInfo.playerID){
        myPlayerInfo.balance = gotHireInfo.balance;
        updateBossPanel(myPlayerInfo);
    }
    let hireInfo={terrID:gotHireInfo.terrID}
    if (gotHireInfo.hireGeneral) {
        hireInfo.general=true;
        activeGameState.playersState.find(pl => pl.id === gotHireInfo.playerID).generals.push({terrID:gotHireInfo.terrID,active:true})
    };
    if(gotHireInfo.hireBandits>0) {
        hireInfo.bandits = gotHireInfo.hireBandits
        activeTerritoriesState.find(item => Number(item.id) === Number(gotHireInfo.terrID)).bandits+= gotHireInfo.hireBandits;
    }
    hireArchive.push(hireInfo);
    console.log("hireArchive ", hireArchive);


    animation_hireBandits(gotHireInfo);
    animation_hireGeneral(gotHireInfo);

}
