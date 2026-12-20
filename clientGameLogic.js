// Правила на стороне браузера. Щелчок по карте приходит в territoryOnClick. После ответа сервера клиент
// обновляет свою копию комнаты.
// Подключаем отрисовку карты и игровых окон из ./ui/clientGameScreen.js.
import {    activeMapData,
            // Сеть доставляет команды, экран показывает места выбора. Здесь связываем щелчок игрока с правилами его
            // нынешней фазы.
            drawRoomState, updateBossPanel, updateGameStatusText, showPoliceTensionReport,
            showBalanceWindow,
            // Рисуем возможные направления движения и спрашиваем, оставить ли территорию целиком.
            showMoveTerrTarget , showMoveWindow, showAbandonTerritoryWindow,
            // Показываем доступные цели, выбор сил и окно боя.
            showAttackTerrTarget, showAttackWindow, showBattleWindow,
            // Открываем составление предложения союзнику и обсуждение ответа.
            showDoubleAttackOfferComposer, showDoubleAttackNegotiation,
            showDoubleAttackDeclined,
            // Отмечаем участки союзников и показываем или убираем подсказку на карте.
            showDoubleAttackTargets, showMapSelectionHint, closeMapSelectionHint,
            // Открываем форму покупки и показываем нанятых бойцов.
            showHireWindow, animation_hireBandits, animation_hireGeneral,
            showAllTerrTarget,
            // Отмечаем варианты отступления, освобождения и расстановки, затем можем сбросить выделение.
            clearAllTerrTarget, showBattleRetreatTargets, showPrisonReleaseTargets, showInitialSetupTargets,
            // Управляем подсказкой расстановки и выбором потерь при нехватке зарплаты.
            showInitialSetupPrompt, closeInitialSetupPrompt, showWageLossTargets,
            // Сообщаем об арестах и предлагаем разделить славу за совместную атаку.
            showPrisonNotice, showDoubleAttackGloryChoice } from "./ui/clientGameScreen.js";

import { sendtoServer, getDeviceAccounts } from "./clientNetwork.js";
import { updateDeviceTopBar, updateRoomAdminState, updateRoomPhaseUndo } from "./ui/clientShell.js";

export let activeTerritoriesState;
export let activeGameState;
// myPlayerInfo — игрок, от имени которого сейчас действует клиент.
export let myPlayerInfo;
//export let activeTerr;
export let moveInfo = {};
export let attackInfo = {};
// hireArchive — уже сделанные покупки этого хода для проверки лимитов.
export let hireArchive = [];
// После обновления нескольких панелей проверка победы может сработать повторно. Ждём один ответ на одну
// заявку.
const pendingVictoryClaims = new Set();
// В бою с полицией за один раунд нужен только один автоматический запрос броска.
const policeAutoRollRequests = new Set();

// После обновления очков или карты ищет победителя по славе либо исчезновению полиции. Отправляет серверу одну
// заявку на проверку исхода. Значение не возвращает.
export function maybeClaimGameVictory(awardOrder = []) {
    // Без полученных правил нельзя определить победителя. До конца расстановки стартовое положение не считается
    // победой.
    const state = activeGameState?.gameState;
    const settings = activeGameState?.gameSettings ?? {};
    // Ждём данных партии и решения о разделе славы. Если победа уже зафиксирована, повторный запрос не нужен.
    if (!activeGameState || !state || state.gameResult || state.gloryWinner || state.pendingDoubleAttackGlory) return;
    // В лобби и до окончания расстановки победу не проверяем.
    if (state.activePhase === "setup" || state.activePhase === "lobby" || state.setup?.stage !== "complete" && state.setup) return;
    // У каждого стола своя цель по славе и очередь. Одинаковый счёт в другой комнате не имеет значения.
    const roomID = Number(activeGameState.roomID ?? activeGameState.id);
    // Для заявки берём целый порог славы, минимум одно очко. Без пригодного значения используем десять.
    const target = Math.max(1, Math.floor(Number(settings.gloryToWin) || 10));
    const playerOrder = (settings.playerOrder ?? []).map(Number);
    const players = activeGameState.playersState ?? [];
    // При нескольких наградах сначала смотрим на получателей по порядку выдачи, затем на остальных по очереди
    // хода.
    const awardedIDs = (awardOrder ?? []).map(award => Number(award.playerID));
    // В thresholdPlayer ищем первого победителя. Набор Set убирает повторы, map берёт для каждого номера первую
    // запись игрока с таким же номером.
    const thresholdPlayer = [...new Set(awardedIDs)].map(id => players.find(player => Number(player.id) === id))
        // Для каждого найденного игрока проверяем порог славы. find возвращает первого, у кого очков достаточно.
        .find(player => player && Number(player.gloryPoints) >= target)
        // Если среди награждённых подходящего игрока нет, для каждого номера из обычной очереди снова находим его
        // запись.
        ?? playerOrder.map(id => players.find(player => Number(player.id) === id))
            .find(player => player && Number(player.gloryPoints) >= target);
    // Нужно сообщить серверу и предполагаемого победителя, и основание для проверки.
    let type = "";
    let winnerID = null;
    // Достижение цели по славе проверяем раньше, чем исчезновение полиции.
    if (thresholdPlayer) {
        type = "glory_threshold";
        winnerID = Number(thresholdPlayer.id);
    // Если никто не достиг цели, даже один оставшийся полицейский объект удерживает игру от завершения.
    } else {
        // В policeCount считаем только территории, чей владелец обозначен как участок или департамент.
        const policeCount = (activeGameState.territoriesState ?? []).filter(territory =>
            // Проверка возвращает true для владельцев −1 и −2. После отбора берём число таких территорий.
            Number(territory.owner) === -1 || Number(territory.owner) === -2).length;
        // Пока на карте остаётся полиция, победы за её полное устранение нет.
        if (policeCount !== 0) return;
        // В ranked собираем рейтинг. Для каждого номера запоминаем игрока и его исходное место в очереди.
        const ranked = playerOrder.map((id, order) => ({
            // По номеру ищем первую подходящую запись игрока. Рядом сохраняем его место для разрешения ничьей.
            player: players.find(player => Number(player.id) === id), order
        // Отбрасываем ненайденных игроков и сортируем оставшихся. Функция сравнения определяет, кого поставить выше.
        })).filter(item => item.player).sort((a, b) =>
            // Сначала сравниваем очки по убыванию. Если разность равна нулю, сравниваем места по возрастанию.
            (Number(b.player.gloryPoints) || 0) - (Number(a.player.gloryPoints) || 0) || a.order - b.order);
        // При отсутствии полиции нужен лидер по славе. Без участников объявлять победителя нельзя.
        if (!ranked.length) return;
        type = "police_eliminated";
        winnerID = Number(ranked[0].player.id);
    }
    // Повторный расчёт того же исхода не должен породить вторую заявку. Запоминаем только успешно отправленный
    // запрос.
    const claimKey = `${roomID}:${type}:${winnerID}`;
    if (pendingVictoryClaims.has(claimKey)) return;
    if (sendtoServer("claimGameVictory", { roomID, type, winnerID })) pendingVictoryClaims.add(claimKey);
}

// При отказе сервера снимает запрет на повторную заявку и при необходимости снова проверяет порог славы.
// Значение не возвращает.
export function handleGameVictoryClaimResult(input) {
    // После отказа разрешаем повторную проверку в этой комнате. Если сработало другое условие победы, проверяем
    // его сразу.
    if (input?.ok || !input?.roomID) return;
    // prefix — общая начальная часть ключей для поиска.
    const prefix = `${Number(input.roomID)}:`;
    for (const key of pendingVictoryClaims) if (key.startsWith(prefix)) pendingVictoryClaims.delete(key);
    if (input.reason === "gloryThreshold") queueMicrotask(() => maybeClaimGameVictory());
}

// После хода полиции применяет изменения игроков и территорий, обновляет карту и показывает последствия рейда.
// Значение не возвращает.
export function applyPoliceUpdate(info) {
    // Запоздалое сообщение из прошлого стола не должно перекрасить нынешнюю карту.
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    // Облава может одновременно передать землю полиции и убрать командиров нескольких игроков.
    const changedTerritories = info.territories ?? info.roomState?.territoriesState ?? [];
    const changedPlayers = info.players ?? info.roomState?.playersState ?? [];
    // При получении поправки переносит новые поля в существующую запись и убирает перечисленные сервером старые
    // поля. Значение не возвращает.
    const applyEntityUpdate = (current, update) => {
        // При частичном обновлении стираем исчезнувшие поля явно, иначе на карте останутся старые признаки ареста.
        if (update.changes) {
            Object.assign(current, update.changes);
            for (const key of update.unset ?? []) delete current[key];
        } else Object.assign(current, update);
    };
    // Применяем изменения к существующим участкам по их номерам, сохраняя всё, чего облава не коснулась.
    for (const updated of changedTerritories) {
        const current = activeTerritoriesState?.find(item => Number(item.id) === Number(updated.id));
        if (current) applyEntityUpdate(current, updated);
    }
    // Расположение командиров и список заключённых хранятся у игроков, поэтому одного обновления земли
    // недостаточно.
    for (const updated of changedPlayers) {
        const current = activeGameState.playersState?.find(item => Number(item.id) === Number(updated.id));
        if (current) applyEntityUpdate(current, updated);
    }
    myPlayerInfo = activeGameState.playersState?.find(p => Number(p.id) === Number(myPlayerInfo?.id)) ?? myPlayerInfo;
    // На панели нужны свежие данные владельца и напряжение. Ноль тоже должен заменить прежний уровень.
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    if (info.policeLevel !== undefined) activeGameState.gameState.policeLevel = info.policeLevel;
    // Если облава закончила партию, экран должен знать итог до показа следующих действий.
    if (info.gameResult !== undefined) activeGameState.gameState.gameResult = info.gameResult;
    if (info.gloryWinner !== undefined) activeGameState.gameState.gloryWinner = info.gloryWinner;
    drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
    updateGameStatusText();
    maybeClaimGameVictory();
    // Отделяем личные последствия ареста от общего отчёта о броске полиции.
    const raidReport = info.raidReport ?? info.report?.find(event => event.territoryID !== undefined || event.error) ?? null;
    // prisonEvents — аресты и освобождения для уведомления игроков.
    const prisonEvents = info.prisonEvents ?? raidReport?.prisonEvents ?? [];
    if (prisonEvents.length) showPrisonNotice(prisonEvents);
    if (info.policeTension) showPoliceTensionReport({
        ...info.policeTension,
        raid: raidReport,
        currentLevel: Number(info.policeLevel ?? info.roomState?.gameState?.policeLevel ?? 0)
    });
}

// Первый щелчок запоминает, откуда идёт отряд. Второй выбирает цель и не должен заменить исходную точку.
let underPhasa = 1; //1 - источник/sourse, 2 - цель/targed
// Пока открыт выбор пути отхода или позиции союзника, щелчок по карте относится к нему.
let battleMapChoice = null;
// doubleAttackDraft — незавершённое предложение союзнику.
let doubleAttackDraft = null;
// При освобождении, расстановке и нехватке зарплаты обычные действия на карте временно уступают место
// обязательному выбору.
let prisonReleaseChoice = null;
let initialSetupVisible = false;
let initialSetupPromptKey = null;
// wageLossSelection — текущий выбор потерь при нехватке зарплаты.
let wageLossSelection = null;

// При нехватке денег на зарплату подсвечивает территории, с которых можно снять одного бандита. Значение не
// возвращает.
export function beginWageLossSelection(info) {
    // Решение о потерях принимает владелец долга. На общем устройстве проверяем все подключённые аккаунты.
    if (!info || !activeGameState) return;
    const playerID = Number(info.playerID);
    const localIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (!Number.isFinite(playerID) || Number(myPlayerInfo?.id) !== playerID || !localIDs.has(playerID)) {
        console.info("[WAGE LOSS] Выбор не активирован для этого клиента", { playerID, localPlayerID: myPlayerInfo?.id, localIDs: [...localIDs] });
        return;
    }
    // Запоминаем комнату и сколько бандитов осталось убрать, чтобы продолжить выбор после следующего ответа.
    wageLossSelection = { roomID: Number(info.roomID ?? activeGameState.roomID ?? activeGameState.id), remaining: Number(info.remaining) || 0,
        // Сохраняем номер игрока и последнюю выбранную территорию. Если выбора ещё не было, оставляем null.
        playerID, lastTerritoryID: info.lastTerritoryID == null ? null : Number(info.lastTerritoryID) };
    console.info("[WAGE LOSS] Режим снятия активирован", wageLossSelection);
    document.getElementById("balanceOverlay")?.remove();
    document.getElementById("balanceWindow")?.remove();
    // Для снятия людей годятся только собственные гарнизоны, в которых кто-то остался.
    const owned = (activeGameState.territoriesState ?? []).filter(t => Number(t.owner) === wageLossSelection.playerID
        && Number(t.bandits) > 0);
    // Самых больших гарнизонов может быть несколько. Сначала оставляем все равные варианты.
    const maximumBandits = Math.max(0, ...owned.map(t => Number(t.bandits) || 0));
    // maximumTerritories — территории с таким максимальным отрядом.
    const maximumTerritories = owned.filter(t => Number(t.bandits) === maximumBandits);
    // Когда есть выбор, нельзя снова снимать с прошлого участка. Если он один самый большой, он остаётся
    // доступным.
    const available = maximumTerritories.length > 1
        && maximumTerritories.some(t => Number(t.id) !== Number(wageLossSelection.lastTerritoryID))
        ? maximumTerritories.filter(t => Number(t.id) !== Number(wageLossSelection.lastTerritoryID))
        : maximumTerritories;
    // Подсвечиваем только те земли, на которых можно снять следующего бандита.
    const targets = available.map(t => Number(t.id));
    showWageLossTargets(targets, wageLossSelection.remaining, wageLossSelection.playerID);
}

// После решения сервера меняет численность отряда и баланс. Если потери ещё остались, снова предлагает выбор.
// Значение не возвращает.
export function applyWageLossUpdate(info) {
    // Подтверждение относится к одной комнате и одному гарнизону. При последней потере может смениться хозяин
    // земли.
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(info.territory?.id ?? info.territoryID));
    if (territory && info.territory) Object.assign(territory, info.territory);
    // Из-за сокращения армии меняются затраты. Берём расчёт игрока из подтверждения сервера.
    const player = activeGameState.playersState?.find(item => Number(item.id) === Number(info.playerID));
    if (player && info.playerBalance) player.balance = info.playerBalance;
    // После последней потери убираем подсказку и возвращаем карте обычное управление.
    if (info.complete) {
        wageLossSelection = null;
        delete activeGameState.gameState.pendingWageLoss;
        clearAllTerrTarget();
    // Если долг остался, запоминаем, где только что сняли бандита, чтобы правильно ограничить следующий выбор.
    } else if (wageLossSelection && Number(info.playerID) === wageLossSelection.playerID) {
        wageLossSelection.remaining = Number(info.remaining) || 0;
        wageLossSelection.lastTerritoryID = info.lastTerritoryID == null ? wageLossSelection.lastTerritoryID : Number(info.lastTerritoryID);
    }
    // Для панели используем обновлённую карточку аккаунта, который сейчас выбран на устройстве.
    const localPlayer = activeGameState.playersState?.find(item => Number(item.id) === Number(myPlayerInfo?.id));
    if (localPlayer) { myPlayerInfo = localPlayer; updateBossPanel(localPlayer); }
    drawRoomState(activeGameState.territoriesState, activeGameState.playersState);
    // Каждый снятый бандит может изменить самый большой гарнизон. Пересчитываем доступные места до нового щелчка.
    if (!info.complete && wageLossSelection && Number(info.playerID) === wageLossSelection.playerID) {
        beginWageLossSelection(wageLossSelection);
    }
}

// Когда заключённые выходят, оставляет варианты текущего игрока и показывает, куда вернуть первую группу.
export function beginPrisonReleaseChoice(choices) {
    // При нескольких освобождениях сначала размещаем первую ожидающую фигуру.
    prisonReleaseChoice = (choices ?? []).filter(choice => Number(choice.playerID) === Number(myPlayerInfo?.id));
    if (prisonReleaseChoice.length) showPrisonReleaseTargets(prisonReleaseChoice[0].options, myPlayerInfo.id);
}

// При нажатии кнопки действия отправляет запрос от имени выбранного игрока. Значение не возвращает.
export function actionClick() {
    //console.log("Action button clicked");
    // Кнопка передаёт намерение действовать за текущего игрока. Состав армии здесь ещё не меняется.
    sendtoServer("requestAction", {roomID: activeGameState.roomID, playerID: myPlayerInfo.id});
    // Здесь вы можете добавить логику для кнопки "Action"
    // Например, отправить запрос на сервер или изменить состояние игры
}

// По нажатию «Далее» сообщает серверу, какую фазу игрок хочет закончить. Значение не возвращает.
export function askNextPhase() {
    //console.log("Next button clicked");
    // Указываем фазу, которую игрок видит сейчас. Повторный щелчок «Далее» не должен пропустить ещё один этап.
    const expectedPhase = typeof activeGameState.gameState.activePhase === "string"
        ? activeGameState.gameState.activePhase
        : activeGameState.gameSettings.phaseOrder[activeGameState.gameState.activePhase];
    sendtoServer("requestNextPhase", {roomID: activeGameState.roomID, playerID: myPlayerInfo.id, expectedPhase});
    // Здесь вы можете добавить логику для кнопки "Next"
    // Например, отправить запрос на сервер или изменить состояние игры

}

// При сохранении правок отправляет их от имени администратора. Возвращает признак отправки.
export function adminEditGame(request) {
    // Администратор может быть дополнительным аккаунтом. Отправляем правку через его подключение, иначе сервер
    // увидит другого автора.
    if (!activeGameState) return false;
    const adminPlayerID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.adminPlayerID);
    // adminAccount — аккаунт администратора на устройстве.
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === adminPlayerID);
    if (!adminAccount) return false;
    return sendtoServer("adminEditGame", { ...request, roomID: activeGameState.roomID }, adminPlayerID);
}

// По выбору администратора просит заменить карту в указанной ячейке игрока. Возвращает признак отправки.
export function adminReplaceQuest(targetPlayerID, slot, questId = null) {
    // У замены чужой карты отдельная проверка прав. На общем устройстве находим именно подключение
    // администратора.
    if (!activeGameState) return false;
    const adminPlayerID = Number(JSON.parse(localStorage.getItem("activeRoom") || "null")?.adminPlayerID);
    const adminAccount = getDeviceAccounts().find(account => Number(account.playerID) === adminPlayerID);
    if (!adminAccount) return false;
    return sendtoServer("adminReplaceQuest", { roomID: activeGameState.roomID, targetPlayerID: Number(targetPlayerID), slot: Number(slot), questId }, adminPlayerID);
}

// После совместной победы передаёт серверу решение организатора о разделе славы. Значение не возвращает.
export function chooseDoubleAttackGlory(battleID, share) {
    // Вопрос о награде привязан к бою. Номер помогает отличить его от результата другого совместного нападения.
    if (!activeGameState || !myPlayerInfo) return;
    sendtoServer("chooseDoubleAttackGlory", {
        roomID: activeGameState.roomID, battleID, share, playerID: myPlayerInfo.id
    // Действие нужно отправить по соединению текущего игрока.
    }, myPlayerInfo.id);
}


// По сообщению о смене фазы обновляет текущий ход и связанные с ним элементы экрана. Значение не возвращает.
export function gotNextPhase(gotNextPhaseInfo){
    // После перехода прошлый выбор участка уже недействителен. Снова ждём первый щелчок.
    console.log("[ FUNC ] gotNextPhase(gotNextPhaseInfo)", gotNextPhaseInfo);
    activeGameState.gameState.activePhase = gotNextPhaseInfo.activePhase;
    activeGameState.gameState.activePlayer = gotNextPhaseInfo.activePlayer;
    selectLocalActor(gotNextPhaseInfo.activePlayer);
    if (gotNextPhaseInfo.policeLevel !== undefined) activeGameState.gameState.policeLevel = gotNextPhaseInfo.policeLevel;
    underPhasa = 1;
    // При долге сначала нужно снять людей, иначе можно перейти дальше с неоплаченной армией.
    if (gotNextPhaseInfo.wageLoss) beginWageLossSelection(gotNextPhaseInfo.wageLoss);
    // Отдельно показываем баланс, если начался расчёт денег и сервер пока не требует снять бандитов.
    if (gotNextPhaseInfo.activePhase === "balance" && !gotNextPhaseInfo.wageLoss
        // Для этого текущий игрок должен ходить с нашего устройства и мы должны получить сам расчёт.
        && Number(gotNextPhaseInfo.activePlayer) === Number(myPlayerInfo?.id) && gotNextPhaseInfo.balance) {
        updateMoney(gotNextPhaseInfo.balance);
        // За владельца хода автоматически завершаем уже рассчитанный баланс. На других устройствах второй запрос не
        // нужен.
        sendtoServer("requestNextPhase", { roomID: activeGameState.roomID, playerID: myPlayerInfo.id, expectedPhase: "balance" });
    }
    updateGameStatusText();
}





// При получении снимка комнаты заменяет местные данные, выбирает игрока устройства и восстанавливает экран
// партии. Значение не возвращает.
export function updateRoomState(newRoomState, awardOrder = []) {
    //console.log("[ FUNC ] updateRoomState");
    //console.log(requestData);
    // check if right room
    // Сначала сверяем открытую комнату. Ответ на более ранний вход мог прийти уже после перехода за другой стол.
    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    if (!activeRoom || Number(activeRoom.id)!==Number(newRoomState.id ?? newRoomState.roomID)) { console.log("[ERROR] Wrong RoomID"); return };
    //console.log(newRoomState);
    activeTerritoriesState = newRoomState.territoriesState;
    activeGameState=newRoomState;
    // Каталог заданий нужен редактору администратора. Обычная личная рука загружается отдельно.
    if (newRoomState.adminQuestCatalog) activeGameState.adminQuestCatalog = newRoomState.adminQuestCatalog;
    localStorage.setItem("activeRoom", JSON.stringify({ ...activeRoom,
        name: newRoomState.roomName ?? activeRoom.name, map: newRoomState.roomMap ?? activeRoom.map,
        maxPlayers: newRoomState.maxPlayers ?? activeRoom.maxPlayers,
        // Если в новом сообщении нет сведений о пароле, сохраняем прежний признак защищённой комнаты.
        hasPassword: newRoomState.hasPassword ?? activeRoom.hasPassword }));
    // Изменение прав в комнате должно отразиться и на доступности административных кнопок.
    if (Object.hasOwn(newRoomState, "adminPlayerID")) {
        updateRoomAdminState(newRoomState.roomID ?? newRoomState.id, newRoomState.adminPlayerID,
            // Передаём меню правила, игроков, положение партии, будущие настройки и состав комнаты.
            newRoomState.gameSettings, newRoomState.playersState, newRoomState.gameState, newRoomState.nextGameConfig, newRoomState.roomMembers);
    }
    updateRoomPhaseUndo(newRoomState.activeTurn?.phaseUndo ?? null);
    hireArchive = newRoomState.activeTurn?.hire ?? [];
    drawRoomState(newRoomState.territoriesState, newRoomState.playersState);

    // На одном устройстве могут быть подключены несколько игроков. Выбираем того, кто может отвечать за текущее
    // действие.
    const localIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    myPlayerInfo =  newRoomState.playersState.find(p => Number(p.id) === Number(newRoomState.gameState.activePlayer)
        && localIDs.has(Number(p.id)))
        ?? newRoomState.playersState.find(p => Number(p.id) === Number(JSON.parse(localStorage.getItem("activePlayer")))
            && localIDs.has(Number(p.id)))
        ?? newRoomState.playersState.find(p => localIDs.has(Number(p.id)));
    // Обновляем карточку действующего аккаунта до перерисовки денег, командира и славы.
    if (myPlayerInfo) {
        localStorage.setItem("activePlayer", JSON.stringify(myPlayerInfo.id));
        updateDeviceTopBar(myPlayerInfo.id);
        window.dispatchEvent(new CustomEvent("device-active-account-changed", { detail: { playerID: Number(myPlayerInfo.id) } }));
    }
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    // После переподключения организатор должен снова увидеть незавершённый вопрос о разделе награды.
    if (newRoomState.gameState?.pendingDoubleAttackGlory
        && (!newRoomState.activeBattle || newRoomState.activeBattle.status === "complete")) {
        const pending = newRoomState.gameState.pendingDoubleAttackGlory;
        showDoubleAttackGloryChoice({ id: pending.battleID, status: "complete", glorySharePending: pending }, myPlayerInfo?.id);
    }
    // Восстанавливаем незаконченные действия, чтобы игрок не застрял в ожидании после обновления страницы.
    if (myPlayerInfo && newRoomState.gameState?.pendingPrisonRelease?.length) {
        beginPrisonReleaseChoice(newRoomState.gameState.pendingPrisonRelease);
    }

    updateGameStatusText();
    updateInitialSetupView();
    // Новая расстановка делает заявки на победу предыдущей игры неактуальными.
    if (newRoomState.gameState?.activePhase === "setup" || newRoomState.gameState?.activePhase === "lobby") {
        for (const key of pendingVictoryClaims) if (key.startsWith(`${roomIDForState(newRoomState)}:`)) pendingVictoryClaims.delete(key);
    }
    maybeClaimGameVictory(awardOrder);
    // Если до отключения оставался долг, снова показываем выбор потерь на карте.
    if (newRoomState.gameState?.pendingWageLoss) beginWageLossSelection(newRoomState.gameState.pendingWageLoss);
    // Если раньше ждали выбора потерь, проверяем, относится ли он к новому состоянию комнаты.
    else if (wageLossSelection && (
        // Выбор устарел, если мы уже в другой комнате.
        wageLossSelection.roomID !== roomIDForState(newRoomState)
        // Он также не нужен после окончания фазы баланса.
        || resolvedActivePhase() !== "balance"
        // И его нельзя переносить на следующего игрока.
        || Number(newRoomState.gameState?.activePlayer) !== wageLossSelection.playerID
    )) {
        wageLossSelection = null;
        clearAllTerrTarget();
    }

}

window.addEventListener("room-settings-updated", event => {
    // Изменение настроек может прийти до ответа о состоянии. Обновляем только тот стол, который открыт сейчас.
    const update = event.detail;
    if (!activeGameState || Number(activeGameState.roomID) !== Number(update?.room?.id)) return;
    activeGameState.gameSettings = update.gameSettings;
    // Цвета и состав за столом могут измениться без полной перезагрузки карты.
    if (Array.isArray(update.playersState)) activeGameState.playersState = update.playersState;
    activeGameState.roomName = update.room.name;
    activeGameState.roomMap = update.room.map;
    updateRoomAdminState(update.room.id, update.room.adminPlayerID, update.gameSettings,
        // Для обновления меню передаём игроков и состояние игры вместе с новыми настройками и членами комнаты.
        activeGameState.playersState, activeGameState.gameState, update.nextGameConfig, update.roomMembers);
    drawRoomState(activeTerritoriesState ?? activeGameState.territoriesState, activeGameState.playersState);
});

// Когда сервер прислал только изменения, переносит их в открытую партию и обновляет её отображение. Значение не
// возвращает.
export function applyRoomDelta(info) {
    // Принимаем частичные изменения только для текущей комнаты, чтобы не смешать партии на одной карте.
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    // Для каждой поправки находит запись по номеру, переносит новые значения и удаляет отменённые поля. Значение не
    // возвращает.
    const patchEntities = (collection, patches) => {
        // Находим запись по номеру. Порядок в пришедшем списке может не совпадать с порядком на экране.
        for (const patch of patches ?? []) {
            const current = collection?.find(item => Number(item.id) === Number(patch.id));
            if (!current) continue;
            Object.assign(current, patch.changes ?? {});
            // Удалённые свойства нужно стереть и здесь, например когда фигура вышла из тюрьмы.
            for (const key of patch.unset ?? []) delete current[key];
        }
    };
    // Изменения общей фазы отделены от изменений отдельных гарнизонов и игроков.
    const gameStateDelta = info.roomDelta?.gameState;
    if (gameStateDelta) {
        Object.assign(activeGameState.gameState, gameStateDelta.changes ?? {});
        for (const key of gameStateDelta.unset ?? []) delete activeGameState.gameState[key];
    }
    patchEntities(activeGameState.playersState, info.roomDelta?.players);
    patchEntities(activeTerritoriesState, info.roomDelta?.territories);
    // Баланс относится к тому, чей ход начался. Это не обязательно выбранный на устройстве аккаунт.
    if (info.balance) {
        const balancePlayer = activeGameState.playersState?.find(item => Number(item.id) === Number(info.activePlayer));
        if (balancePlayer) balancePlayer.balance = info.balance;
    }
    activeGameState.territoriesState = activeTerritoriesState;
    activeGameState.gameState.activePhase = info.activePhase;
    activeGameState.gameState.activePlayer = info.activePlayer;
    activeGameState.gameState.policeLevel = info.policeLevel;
    // При нехватке денег поле должно помнить о долге между щелчками.
    if (info.wageLoss) activeGameState.gameState.pendingWageLoss = info.wageLoss;
    else delete activeGameState.gameState.pendingWageLoss;
    activeGameState.activeTurn = info.roomDelta?.activeTurn ?? activeGameState.activeTurn;
    hireArchive = activeGameState.activeTurn?.hire ?? [];
    selectLocalActor(info.activePlayer);
    // Показываем личные данные уже после применения всех изменений комнаты.
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    updateRoomPhaseUndo(activeGameState.activeTurn?.phaseUndo ?? null);
    drawRoomState(activeTerritoriesState, activeGameState.playersState);
    updateInitialSetupView();
    updateGameStatusText();
    maybeClaimGameVictory();
}

// При сопоставлении двух состояний возвращает числовой номер комнаты из одного из двух вариантов поля.
function roomIDForState(state) { return Number(state.roomID ?? state.id); }

// При входе или смене этапа расстановки показывает подсказку и доступные территории тому, кто сейчас ставит
// фигуры. Значение не возвращает.
function updateInitialSetupView() {
    // Когда расстановка кончилась, прежняя подсветка не должна подменять движение или атаку.
    const setup = activeGameState?.gameState?.setup;
    if (!setup || setup.stage === "complete") {
        if (initialSetupVisible) clearAllTerrTarget();
        if (initialSetupPromptKey !== null) closeInitialSetupPrompt();
        initialSetupVisible = false;
        initialSetupPromptKey = null;
        return;
    }
    initialSetupVisible = true;
    // В начале подсказки указываем, кто сейчас ставит фигуру. На общем устройстве это помогает передать ход.
    const playerID = Number(setup.activePlayer);
    const player = activeGameState.playersState.find(item => Number(item.id) === playerID);
    let promptMessage = "";
    let progress = "";
    // Сначала выбирают стартовую землю, затем по одному размещают оставшихся бандитов.
    if (setup.stage === "territories") {
        promptMessage = "Выберите свою стартовую территорию.";
    } else if (setup.stage === "bandits") {
        // Из общего запаса вычитаем остаток. Прибавляем один, чтобы показать номер следующей фигуры, не выходя за
        // пределы запаса.
        const remaining = Number(setup.remainingBandits?.[playerID]) || 0;
        const total = Number(setup.initialBandits) || 0;
        const nextBandit = Math.min(total, total - remaining + 1);
        promptMessage = `Поставьте бандита ${nextBandit} из ${total}.`;
        progress = ` · ${Math.max(0, nextBandit - 1)}/${total} бандитов уже на карте`;
    // Для генерала и босса важен вид фигуры, а не порядковый номер бандита.
    } else if (setup.stage === "generals") {
        promptMessage = "Поставьте генерала на одну из подсвеченных территорий.";
    } else if (setup.stage === "bosses") {
        promptMessage = "Поставьте босса на одну из подсвеченных территорий.";
    }
    // По сохранённым броскам объясняем, откуда на карте уже взялись департаменты и стартовые земли.
    const departmentRolls = (setup.departmentRolls ?? []).map(roll => `${roll.districtRoll}+${roll.territoryRoll}→${roll.territoryID}`).join(", ");
    const startingRolls = (setup.startingRolls ?? []).map(roll => `${roll.districtRoll}+${roll.territoryRoll}→${roll.territoryID}`).join(", ");
    const rollText = [departmentRolls && `департаменты ${departmentRolls}`, startingRolls && `стартовые территории ${startingRolls}`].filter(Boolean).join("; ");
    // Всем видна очередь, но окно выбора нужно только там, где подключён ходящий игрок.
    const playerName = player?.name ?? `Игрок ${playerID}`;
    const isLocalPlayerTurn = getDeviceAccounts().some(account => Number(account.playerID) === playerID);
    updateGameStatusText(`Расстановка · ${isLocalPlayerTurn ? `${playerName}: ${promptMessage}${progress}` : `ходит ${playerName}`}${rollText ? ` · ${rollText}` : ""}`);
    // Из полученных от сервера целей оставляем существующие на поле участки с учётом этапа расстановки.
    const placementTargets = (setup.targets ?? []).map(Number).filter(Number.isFinite);
    // highlightedTargets — подсвеченные места для выбора.
    const highlightedTargets = placementTargets.filter(territoryID => {
        const territory = activeGameState.territoriesState?.find(item => Number(item.id) === territoryID);
        if (!territory) return false;
        return setup.stage === "bandits" || setup.stage === "territories"
            ? Number(territory.owner) === 0
            : Number(territory.owner) === playerID;
    });
    showInitialSetupTargets(highlightedTargets, playerID);
    // Когда ставит другой игрок, его действия видны, но отвечать за него не предлагаем.
    if (!isLocalPlayerTurn) {
        if (initialSetupPromptKey !== null || document.getElementById("initialSetupPromptWindow")) closeInitialSetupPrompt();
        initialSetupPromptKey = null;
        return;
    }
    // Повторное обновление той же позиции не должно заново открывать уже показанную подсказку.
    const promptKey = `${activeGameState.roomID}:${setup.stage}:${playerID}:${setup.remainingBandits?.[playerID] ?? ""}`;
    if (promptKey !== initialSetupPromptKey || !document.getElementById("initialSetupPromptWindow")) {
        initialSetupPromptKey = promptKey;
        showInitialSetupPrompt({ playerName, message: promptMessage });
    }
}

// После шага расстановки применяет присланные изменения к карте и данным хода. Значение не возвращает.
export function applyInitialSetupDelta(info) {
    // В сообщении может быть только один новый шаг расстановки. Остальные части комнаты оставляем на месте.
    if (!activeGameState || Number(activeGameState.roomID) !== Number(info.roomID)) return;
    if (info.gameState) {
        activeGameState.gameState ??= {};
        // Отсутствие сведений о расстановке сохраняет старый этап. Явное пустое значение завершает подготовку.
        const { setup, ...gameStateChanges } = info.gameState;
        Object.assign(activeGameState.gameState, gameStateChanges);
        if (setup === null) delete activeGameState.gameState.setup;
        // Если пришла часть расстановки, дополняем прежнюю запись setup. Новые поля заменят старые с тем же именем.
        else if (setup) activeGameState.gameState.setup = { ...(activeGameState.gameState.setup ?? {}), ...setup };
    }
    // Обновляем ход и карточки затронутых игроков, например после установки генерала.
    if (info.activeTurn) activeGameState.activeTurn = info.activeTurn;
    for (const updated of info.players ?? []) {
        const player = activeGameState.playersState?.find(item => Number(item.id) === Number(updated.id));
        if (player) Object.assign(player, updated);
    }
    // Если появилась фигура на земле, обновляем её владельца и гарнизон на экране.
    if (info.territory) {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(info.territory.id));
        if (territory) Object.assign(territory, info.territory);
    }
    // При передаче выбора меняется и аккаунт, чьи данные показываем на общей панели.
    if (info.gameState?.activePlayer !== undefined) selectLocalActor(info.gameState.activePlayer);
    if (myPlayerInfo) updateBossPanel(myPlayerInfo);
    updateRoomPhaseUndo(activeGameState.activeTurn?.phaseUndo ?? null);
    drawRoomState(activeTerritoriesState, activeGameState.playersState);
    updateInitialSetupView();
    // После завершения подготовки можно переходить к обычным условиям победы и заданиям.
    if (info.gameState?.setup === null) maybeClaimGameVictory();
}

// Когда очередь дошла до другого аккаунта устройства, делает его текущим и оповещает панели. Значение не
// возвращает.
function selectLocalActor(playerID) {
    // Переключаться можно только на подключённого здесь участника, чья карточка уже известна в комнате.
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

// При проверке хода возвращает номер активного игрока. Сначала ищет прямое совпадение, затем пробует место в
// очереди. Если значение нельзя прочитать как число, возвращает null.
function resolvedActivePlayerID() {
    // В raw сохраняем числовое значение activePlayer. Оно может обозначать и игрока, и место в очереди.
    const raw = Number(activeGameState?.gameState?.activePlayer);
    // Если получилось не число или бесконечность, возвращаем null, потому что определить участника нельзя.
    if (!Number.isFinite(raw)) return null;
    // Сравниваем raw с номером каждого игрока. При первом совпадении проверка вернёт true, а функция сразу вернёт
    // сам номер.
    if ((activeGameState?.playersState ?? []).some(player => Number(player.id) === raw)) return raw;
    // В order берём очередь именно этой комнаты. Если очереди нет, проверить место в ней не получится.
    const order = activeGameState?.gameSettings?.playerOrder ?? [];
    // Если raw указывает на место в очереди, вычитаем один, чтобы получить индекс массива. Например, второе место
    // имеет индекс 1. Вне очереди оставляем исходное число.
    return Number.isInteger(raw) && raw >= 1 && raw <= order.length ? Number(order[raw - 1]) : raw;
}

// Перед обработкой щелчка возвращает имя текущей фазы по строке или индексу, при неудаче null.
function resolvedActivePhase() {
    // Название фазы иногда приходит сразу, иногда хранится её позиция. Приводим оба варианта к одному виду для
    // обработки щелчков.
    const phase = activeGameState?.gameState?.activePhase;
    if (typeof phase === "string") return phase;
    // order — последовательность для определения очереди.
    const order = activeGameState?.gameSettings?.phaseOrder ?? [];
    return Number.isInteger(Number(phase)) ? order[Number(phase)] ?? null : null;
}

// При щелчке по карте сначала проверяет особые действия, затем направляет выбор обработчику текущей фазы.
// Возвращает результат выбранного обработчика или завершает работу без значения.
export function territoryOnClick(terrID) {
    // Невыплаченная зарплата имеет приоритет над обычными приказами. Выбор участка сейчас означает потерю одного
    // бандита.
    if (wageLossSelection) {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(terrID));
        // owned — владения рассматриваемого игрока.
        const owned = (activeTerritoriesState ?? []).filter(item => Number(item.owner) === wageLossSelection.playerID && Number(item.bandits) > 0);
        // Даже после подсветки заново сравниваем гарнизоны. Предыдущий ответ сервера мог изменить доступные цели.
        const maximumBandits = Math.max(0, ...owned.map(item => Number(item.bandits) || 0));
        const maximumTerritories = owned.filter(item => Number(item.bandits) === maximumBandits);
        const available = maximumTerritories.length > 1
            && maximumTerritories.some(item => Number(item.id) !== Number(wageLossSelection.lastTerritoryID))
            ? maximumTerritories.filter(item => Number(item.id) !== Number(wageLossSelection.lastTerritoryID))
            : maximumTerritories;
        // При промахе оставляем игроку возможность выбрать подходящую землю, не посылая ошибочный приказ.
        if (!territory || !available.some(item => Number(item.id) === Number(territory.id))) {
            return showMapSelectionHint("Выберите подсвеченную территорию с наибольшим числом бандитов.");
        }
        // Запрашиваем ровно одну потерю от имени должника. Уменьшать гарнизон будем по ответу сервера.
        const request = { roomID: wageLossSelection.roomID, territoryID: Number(terrID), bandits: 1 };
        const sent = sendtoServer("chooseWageLoss", request, wageLossSelection.playerID);
        console.info("[WAGE LOSS] Отправлен выбор снятия", { request, sent });
        // Если связи нет, игрок должен видеть, что выбранная потеря ещё не засчитана.
        if (!sent) showMapSelectionHint("Нет WebSocket-соединения для активного игрока.");
        return;
    }
    // При подготовке совместной атаки щелчок выбирает место выхода союзника. Цель уже сохранена.
    if (doubleAttackDraft) {
        const id = Number(terrID);
        if (!doubleAttackDraft.options.includes(id)) return showMapSelectionHint("Выберите одну из подсвеченных территорий союзника.");
        // У помощника должен остаться гарнизон, поэтому нельзя просто отправить все его силы.
        const territory = activeTerritoriesState.find(item => Number(item.id) === id);
        if ((Number(territory?.bandits) || 0) < 1) return alert("На исходной территории должен оставаться хотя бы один бандит.");
        // Выясняем, каких генералов и босса можно предложить с этого участка.
        const player = activeGameState.playersState.find(item => Number(item.id) === Number(territory?.owner));
        const generalIndexes = (player?.generals ?? []).map((g, index) => Number(g.pos) === id ? index : -1).filter(index => index >= 0);
        const hasBoss = Number(player?.boss?.pos) === id;
        // Сохраняем исходную заявку организатора, пока игрок редактирует вклад помощника.
        const draft = doubleAttackDraft;
        const organizerPlayer = activeGameState.playersState.find(item => Number(item.id) === Number(draft.organizerID));
        closeMapSelectionHint();
        clearAllTerrTarget();
        showDoubleAttackOfferComposer({ title: "Ваш состав для двойной атаки",
            maxBandits: Number(territory?.bandits) || 0, hasBoss, generalIndexes,
            sourcePlayerID: Number(territory?.owner), sourceTerritoryID: id,
            initialForce: {},
            // Для сравнения показываем силы организатора с его номером и исходной территорией.
            otherForce: { playerID: draft.organizerID, territoryID: draft.organizer.fromTerrID,
                force: draft.organizer, role: `${organizerPlayer?.name || "Организатор"} отправляет` },
            // После подтверждения передаём выбранные силы и предложение серверу. Ответ придёт отдельно, функция ничего не
            // возвращает.
            onSubmit: offer => {
                doubleAttackDraft = null; clearAllTerrTarget();
                // После заполнения обоих отрядов передаём условия на согласование. До принятия бой не начался.
                sendtoServer("requestDoubleAttack", { roomID: activeGameState.roomID, fromTerrID: draft.organizer.fromTerrID,
                    toTerrID: draft.organizer.toTerrID, organizer: draft.organizer, helperTerrID: id, offer }, draft.organizerID);
            }, onCancel: () => { doubleAttackDraft = null; clearAllTerrTarget(); }
        });
        return;
    }
    // При освобождении отвечаем на первый открытый вопрос. Места для босса и генерала могут различаться.
    if (prisonReleaseChoice?.length) {
        const choice = prisonReleaseChoice[0];
        const territoryID = Number(terrID);
        // Номер ареста связывает выбранную землю с конкретной группой заключённых.
        if (!choice.options.map(Number).includes(territoryID)) return alert("Выберите одну из подсвеченных территорий.");
        sendtoServer("choosePrisonRelease", { roomID: activeGameState.roomID, raidID: choice.raidID,
            kind: choice.kind, generalId: choice.generalId, territoryID, playerID: choice.playerID }, choice.playerID);
        prisonReleaseChoice = null;
        clearAllTerrTarget();
        return;
    }
    // Пока ждём ответ об отступлении, второе нажатие не может изменить выбранное место.
    if (battleMapChoice) {
        if (battleMapChoice.pending) return;
        const territoryID = Number(terrID);
        // Нельзя отступить на произвольную землю. Оставляем окно выбора, если игрок промахнулся.
        if (!battleMapChoice.options.includes(territoryID)) {
            alert("Выберите одну из подсвеченных территорий.");
            return;
        }

        // Босс ищет личное убежище, а отряд защиты выбирает пункт отхода всей группы. Эти решения сервер принимает
        // отдельно.
        const { battle, kind } = battleMapChoice;
        battleMapChoice.pending = true;
        clearAllTerrTarget();
        if (kind === "boss") chooseBossRetreat(battle, territoryID, battleMapChoice.playerID);
        else chooseBattleRetreat(battle, territoryID, battleMapChoice.playerID);
        return;
    }
    // Во время расстановки щелчок ставит фигуру, даже если на экране уже видны обычные кнопки фаз.
    if (!activeGameState?.gameState || !myPlayerInfo) return;
    const setup = activeGameState.gameState.setup;
    if (setup && setup.stage !== "complete") {
        // Указание места принимаем только от текущего участника и только в пределах предложенной подсветки.
        if (Number(setup.activePlayer) !== Number(myPlayerInfo.id)) return alert("Сейчас расставляет другой игрок.");
        if (!(setup.targets ?? []).map(Number).includes(Number(terrID))) return alert("Выберите одну из подсвеченных территорий.");
        sendtoServer("setupPlacement", { roomID: activeGameState.roomID, territoryID: Number(terrID), playerID: myPlayerInfo.id }, myPlayerInfo.id);
        return;
    }
    // Сверяем владельца хода с выбранной учётной записью, прежде чем отдать приказ от её имени.
    const activePlayerID = resolvedActivePlayerID();
    const selectedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    const activePlayerInfo = activeGameState.playersState.find(player => Number(player.id) === activePlayerID);
    if (activePlayerInfo && Number(activePlayerInfo.id) === selectedPlayerID) myPlayerInfo = activePlayerInfo;
    // На общем устройстве можно действовать за подключённого игрока. Чужой ход по щелчку не передаётся.
    if (activePlayerID !== selectedPlayerID) {
        underPhasa = 1;
        clearAllTerrTarget();
        return alert("Сейчас не ваш ход.");
    }
    // Одно место на карте может быть началом движения, целью атаки или местом найма. Это зависит от фазы.
    switch (resolvedActivePhase()) {
        // Во время баланса обычный щелчок ничего не меняет. Обязательные потери уже обработаны выше.
        case "balance":  {return;}
        // Для движения выбираем путь по собственным владениям.
        case "move":     {return     terrClick_PhaseMove  (terrID);}
        // Для атаки ищем соседнюю цель за границей своих владений.
        case "attack":   {return     terrClick_PhaseAttack  (terrID);}
        // Полиция действует по результату броска, выбирать ей цель щелчком нельзя.
        case "police":   {return;}
        // При найме достаточно выбрать один гарнизон с командиром.
        case "hire":     {return     terrClick_PhaseHire  (terrID);}
        default: console.log("[ ERR ] random click, phase");
    };
};





/*
============================================================
=========================  BALANCE  ========================
============================================================
*/

// При получении расчёта денег обновляет баланс игрока и показывает подробности. Значение не возвращает.
export function updateMoney(gotMoneyInfo){
    // Сведения о деньгах нужны панели и окну расчёта. Берём подтверждённые сервером значения.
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

// В фазе движения решает, выбирает игрок исходную территорию или уже место назначения. Возвращает результат
// выбранного обработчика или завершает работу без значения.
function terrClick_PhaseMove(terrID){
    // В начале движения ждём свою территорию, после её выбора ждём соседнюю точку назначения.
    let activePhase = activeGameState.gameState.activePhase;
    //console.log("Phase Move: ", activePhase, " underPhasa: ",underPhasa);
    switch (underPhasa) {
        case 1:     {return terrClick_PhaseMove_source(terrID);}
        case 2:     {return terrClick_PhaseMove_target(terrID);}
        default: console.log("[ERR], phase: ", activePhase, " underPhasa: ",underPhasa);
    };
}

// При первом щелчке проверяет свои силы и доступных соседей. Запоминает откуда идти и подсвечивает цели.
// Отдельного значения не возвращает.
function terrClick_PhaseMove_source(terrID){
        //movedBandits[terrID] = usedBand + 1;
        //console.log(movedBandits);

    //const moved = movedBandits.territories.find(item => item.id === terrID);
    // Исходный участок должен существовать и принадлежать игроку.
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(terrID));
    if (!territory) return;

    if(Number(territory.owner)!==Number(myPlayerInfo.id)) {return alert("Wrong territory"); }
    // С пустого участка нельзя отправить гарнизон. Запоминаем, где находятся выбранные силы.
    if ((Number(territory.bandits) || 0) < 1) return alert("На исходной территории должен оставаться хотя бы один бандит.");
    // Начинаем заполнять moveInfo данными исходной территории. Они понадобятся при выборе цели и состава.
    moveInfo = {
        fromTerrID: terrID,
        terrOwner: territory.owner
    };


    //bandits
    // Разрешаем передвинуть только ещё не ходивших людей и оставляем одного охранника дома.
    moveInfo.totalBandits = Math.max(0, Number(territory.bandits) || 0);
    moveInfo.activeBandits = Math.max(0, Math.min(Number(territory.activeBandits) || 0, moveInfo.totalBandits - 1));

    //boss

    moveInfo.activeBoss=myPlayerInfo.boss.active;
    // Босс доступен только на участке, где стоит его фигура и ещё может ходить.
    if (Number(myPlayerInfo.boss.pos)!==Number(terrID)) {
        moveInfo.activeBoss=false
    };


    //general
    // Проверяем командиров отдельно. Для полного ухода важно, можно ли переместить всех за один приказ.
    const general = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
    moveInfo.activeGeneral = general?.active === true;
    const hasBossAtSource = Number(myPlayerInfo.boss?.pos) === Number(terrID);
    const generalsAtSource = myPlayerInfo.generals.filter(g => Number(g.pos) === Number(terrID));
    moveInfo.abandonBoss = hasBossAtSource;
    moveInfo.abandonGeneral = generalsAtSource.length === 1;
    // В canAbandonTerritory запишем, может ли уйти весь отряд. Первое условие — на территории остался ровно один
    // бандит.
    moveInfo.canAbandonTerritory = moveInfo.totalBandits === 1
        // Этот бандит должен быть доступен для движения.
        && Number(territory.activeBandits) > 0
        // Если здесь есть босс, он тоже должен иметь возможность двигаться.
        && (!hasBossAtSource || myPlayerInfo.boss.active === true)
        // Здесь разрешён максимум один генерал. Проверка каждого генерала возвращает true, если он ещё может двигаться.
        && generalsAtSource.length <= 1 && generalsAtSource.every(g => g.active === true);


    //if (terrInfo.terrOwner!==myPlayerInfo.id) {alert("Wrong territory ("+terrID+")"); return}
    // Если можно забрать последнего охранника и командиров, предлагаем отдельно подтвердить потерю владения.
    if (moveInfo.canAbandonTerritory) {
        const availableTargets = showMoveTerrTarget(moveInfo);
        if (!availableTargets?.length) return alert("У этой территории нет доступных соседних территорий для перемещения.");
        // Сначала спрашиваем, оставить ли территорию. При согласии обработчик включает полный уход и переводит выбор к
        // цели. Значение не возвращает.
        showAbandonTerritoryWindow(moveInfo, () => {
            moveInfo.abandonTerritory = true;
            underPhasa = 2;
        // При обычном движении выбираем место назначения без полного ухода. Значение не возвращаем.
        }, () => {
            underPhasa = 2;
        // При отмене снимаем подсветку и возвращаемся к выбору начала пути. Значение не возвращаем.
        }, () => {
            clearAllTerrTarget();
            underPhasa = 1;
        });
    // При обычном движении подсвечиваем доступные направления только для отряда, которому есть чем ходить.
    } else if ((moveInfo.activeBandits > 0) || (moveInfo.activeGeneral) || (moveInfo.activeBoss)) {
        const availableTargets = showMoveTerrTarget(moveInfo);
        if (!availableTargets?.length) return alert("У этой территории нет доступных соседних территорий для перемещения.");
        underPhasa=2;
    } else {
        console.log(moveInfo.activeBandits)
        alert("Nobody can move");
    }
};

// При втором щелчке проверяет направление и открывает выбор состава для перемещения. Значение не возвращает.
function terrClick_PhaseMove_target(terrID){
    // Из постоянной схемы берём соседей, из состояния партии их нынешних хозяев. Двигаться можно только к своим.
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(moveInfo.fromTerrID));
    const myNeighborTerr = (source?.neighbors ?? []).map(Number).filter(neighborID => {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === neighborID);
        return territory && Number(territory.owner) === Number(myPlayerInfo.id);
    });
    // Повторно проверяем место назначения по текущей карте, пока игрок выбирал границы могли измениться.
    const targetID = Number(terrID);
    if (!myNeighborTerr.includes(targetID)) {
        clearAllTerrTarget();
        underPhasa=1;
    // Полный уход уже определяет состав отправки, второй раз выбирать людей не нужно.
    } else if (moveInfo.abandonTerritory) {
        clearAllTerrTarget();
        underPhasa = 1;
        reqMoveFromTo({ fromTerrID: moveInfo.fromTerrID, toTerrID: targetID, bandits: 1,
            boss: Boolean(moveInfo.abandonBoss), general: Boolean(moveInfo.abandonGeneral), abandonTerritory: true });
    } else {
        //console.log(moveInfo)
        moveInfo.toTerrID = targetID;
        //general
        // Если там уже стоит генерал, ещё одного к нему послать нельзя.
        const targetGeneral = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
        moveInfo.activeGeneral = moveInfo.activeGeneral && !targetGeneral;


        // Открываем выбор состава только при наличии хотя бы одной подвижной фигуры.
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

// После подтверждения состава передаёт серверу запрос перемещения отряда. Значение не возвращает.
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
    // В заявке связываем исходную точку и назначение с выбранными людьми.
    moveInfo.roomID = activeGameState.roomID;
    gotMoveInfo.roomID = activeGameState.roomID;
    //console.log(gotMoveInfo);
    gotMoveInfo.playerID = myPlayerInfo.id;
    // Передаём выбор на сервер. Подтверждённое перемещение увидят все игроки комнаты.
    sendtoServer("requestMove", gotMoveInfo, myPlayerInfo.id);
    //send on server Info, dass ich etwas verschiebe

}



// При подтверждённом перемещении меняет позицию босса и его доступность. Значение не возвращает.
export function upd_moveBoss(moveInfo) {
    // Босс хранится в карточке владельца. Без неё нельзя правильно переставить фигуру на общей карте.
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(moveInfo.playerID));
    if (!player) return;
    // Ставим босса на конечную территорию и отмечаем, что своё действие он потратил.
    player.boss = {pos: Number(moveInfo.toTerrID), active:false};
}

// При подтверждённом перемещении находит нужного генерала и меняет его позицию и доступность. Значение не
// возвращает.
export function upd_moveGeneral(moveInfo) {
    // По возможности используем номер генерала из сообщения. Для старого ответа ищем фигуру на месте выхода.
    const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(moveInfo.playerID));
    // generalID — номер генерала, чтобы отличить его от остальных.
    const generalID = Number.isInteger(Number(moveInfo.generalIndex))
        ? Number(moveInfo.generalIndex)
        : player?.generals?.findIndex(g => Number(g.pos) === Number(moveInfo.fromTerrID));
    // Если такой генерал не найден, оставляем остальных на своих местах.
    const general = player?.generals?.[generalID];
    if (!general || generalID < 0) return;
    general.pos = Number(moveInfo.toTerrID);
    general.active = false;
    // После движения своего командира обновляем также личную панель.
    if (Number(myPlayerInfo?.id) === Number(player.id)) myPlayerInfo.generals = player.generals;
}

// При перемещении пересчитывает бандитов в начале и конце пути и учитывает смену владельца. Значение не
// возвращает.
export function upd_moveBandits(moveInfo) {
    // Для одного перемещения нужны обе земли. Односторонняя правка изменила бы общее число бандитов.
    const territories = activeGameState?.territoriesState;
    // from — начало пути или источник данных.
    const from = territories?.find(t => Number(t.id) === Number(moveInfo.fromTerrID));
    // to — конец пути или место назначения.
    const to = territories?.find(t => Number(t.id) === Number(moveInfo.toTerrID));
    if (!from || !to) return;
    from.bandits = Math.max(0, (Number(from.bandits) || 0) - (Number(moveInfo.bandits) || 0));
    from.activeBandits = Math.max(0, (Number(from.activeBandits) || 0) - (Number(moveInfo.bandits) || 0));
    to.bandits = (Number(to.bandits) || 0) + (Number(moveInfo.bandits) || 0);
    // При полном уходе старое владение на карте теряет цвет игрока.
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

// В фазе атаки решает, выбирает игрок нападающий отряд или цель. Возвращает результат выбранного обработчика или
// завершает работу без значения.
function terrClick_PhaseAttack(terrID){
    // Первый щелчок выбирает свой гарнизон, следующий задаёт направление нападения.
    let activePhase = activeGameState.gameState.activePhase;
    //console.log("Phase Move: ", activePhase, " underPhasa: ",underPhasa);
    switch (underPhasa) {
        case 1:     {return terrClick_PhaseAttack_source(terrID);}
        case 2:     {return terrClick_PhaseAttack_target(terrID);}
        default: console.log("[ERR], phase: ", activePhase, " underPhasa: ",underPhasa);
    };

};

// После первого щелчка проверяет свои войска и показывает допустимые направления нападения. Отдельного значения
// не возвращает.
export function terrClick_PhaseAttack_source(terrID){
    // Перед выбором атакующих проверяем существование земли и её владельца.
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(terrID));
    if (!territory) return;

    if(Number(territory.owner)!==Number(myPlayerInfo.id)) {return alert("Wrong territory"); }
    // Запоминаем исходный гарнизон для окна состава. Пустой участок не может начать нападение.
    if ((Number(territory.bandits) || 0) < 1) return alert("На исходной территории должен оставаться хотя бы один бандит.");
    // Запоминаем в attackInfo позицию и доступные силы для выбора противника и состава атаки.
    attackInfo = {
        fromTerrID: terrID,
        terrOwner: territory.owner
    };


    //bandits
    attackInfo.activeBandits = Math.max(0, (Number(territory.bandits) || 0) - 1);
    attackInfo.totalBandits = Number(territory.bandits) || 0;

    //boss
    // Командиров из других гарнизонов нельзя добавить к этому нападению.
    if (myPlayerInfo.boss.pos===terrID) { attackInfo.activeBoss=true} else {attackInfo.activeBoss = false};

    //general
    attackInfo.generalIndex = myPlayerInfo.generals.findIndex(g => Number(g.pos) === Number(terrID));
    attackInfo.activeGeneral = attackInfo.generalIndex >= 0;
    attackInfo.sourceGeneralCount = myPlayerInfo.generals.filter(g => Number(g.pos) === Number(terrID)).length;


    //console.log(attackInfo);
    //if (gotAttackInfo.terrOwner!==myPlayerInfo.id) {alert("Wrong territory ("+terrID+")"); return}
    // Выбирать цель имеет смысл, только если с этой земли можно отправить отряд.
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

// При выборе цели проверяет доступность территории и открывает окно состава атаки. Значение не возвращает.
export function terrClick_PhaseAttack_target(terrID){
    // Соседство берём из карты. Направление на свой участок относится к движению, поэтому исключаем его из целей
    // атаки.
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(attackInfo.fromTerrID));
    const myNeighborTerr = (source?.neighbors ?? []).map(Number).filter(neighborID => {
        const state = activeTerritoriesState?.find(item => Number(item.id) === neighborID);
        return state && Number(state.owner) !== Number(myPlayerInfo.id);
    });
    // Если щелчок не попал в допустимую цель, не открываем окно отправки отряда.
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
        // Проверяем, какие фигуры можно отправить именно в выбранном направлении.
        const targetGeneral = myPlayerInfo.generals.find(g => Number(g.pos) === Number(terrID));
        attackInfo.activeGeneral = attackInfo.activeGeneral && !targetGeneral;


        // Состав окончательно выбирается в окне атаки. Пока игрок не подтвердил его, бой не начинается.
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

// После подтверждения атаки отправляет её направление и состав от имени выбранного игрока. Значение не
// возвращает.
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
    // В заявке нужны исходный участок, цель и точный состав, в том числе выбранный генерал.
    attackInfo.roomID = activeGameState.roomID;
    gotAttackInfo.roomID = activeGameState.roomID;
    //console.log(gotAttackInfo);
    gotAttackInfo.playerID = Number(actorID);
    // Положение после боя определяет сервер. Щелчок здесь лишь просит разрешить нападение.
    sendtoServer("requestAttack", gotAttackInfo, Number(actorID));
    //send on server Info, dass ich etwas verschiebe

}

// При выборе совместной атаки ищет подходящие владения союзников и предлагает выбрать одно на карте. Отдельного
// значения не возвращает.
export function beginDoubleAttackSelection(info) {
    // Возможный союзник должен иметь выход к той же цели. Ищем его среди соседей цели, даже если он далеко от
    // организатора.
    const mapTerritory = activeMapData?.territories?.find(item => Number(item.id) === Number(info.toTerrID));
    const options = (mapTerritory?.neighbors ?? []).map(Number).filter(id => {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === id);
        const owner = Number(territory?.owner);
        // Свободная земля и полиция не могут стать союзниками. Нужен другой игрок, способный оставить охрану.
        if (!(owner > 0) || owner === Number(myPlayerInfo?.id) || owner === Number(activeTerritoriesState.find(t => Number(t.id) === Number(info.toTerrID))?.owner)) return false;
        const player = activeGameState.playersState.find(item => Number(item.id) === owner);
        // Считаем бандитов и добавляем единицу, если здесь стоит босс этого игрока.
        return (Number(territory.bandits) || 0) + Number(Number(player?.boss?.pos) === id)
            // Отбираем генералов по позиции и прибавляем их число. Вариант подходит, только если всего здесь больше одной
            // фигуры.
            + (player?.generals ?? []).filter(g => Number(g.pos) === id).length > 1;
    });
    // Когда помочь некому, возвращаемся к выбору без отправки приглашения.
    if (!options.length) return alert("Нет соседней территории союзника с войсками для двойной атаки.");
    // В doubleAttackDraft сохраняем копию предложения, номер организатора и допустимые владения союзников до щелчка
    // по карте.
    doubleAttackDraft = { organizer: { ...info }, organizerID: Number(myPlayerInfo.id), options };
    showDoubleAttackTargets(options);
    showMapSelectionHint("Выберите соседнюю территорию союзника, откуда он отправит отряд.");
}

// Во время переговоров посылает ответ участника и при необходимости его вариант состава. Значение не возвращает.
export function respondDoubleAttack(roomID, negotiationID, action, offer = null, actorID = myPlayerInfo?.id) {
    // При ответе важно сохранить номер переговоров, иначе старое подтверждение могло бы запустить другой бой.
    sendtoServer("respondDoubleAttack", { roomID, negotiationID, action, ...(offer ? { offer } : {}) }, Number(actorID));
}

// По событию переговоров показывает предложение, отказ или дальнейший выбор организатора. Возвращает результат
// выбранного обработчика или завершает работу без значения.
export function handleDoubleAttackEvent(info, actorID = myPlayerInfo?.id) {
    // Предложение и отказ показываем тому аккаунту, которому адресован ответ.
    const actor = Number(actorID);
    if (info.event === "offer") return showDoubleAttackNegotiation(info, info.roomID, actor);
    if (info.event === "declined") return showDoubleAttackDeclined(info, actor,
        (request, playerID) => reqAttackFromTo({ ...request, playerID }, playerID),
        () => clearAllTerrTarget());
    // При ожидании решения союзника бой ещё не начался. Ошибку условий показываем отдельно.
    if (info.event === "waiting") return;
    if (info.event === "error") alert(info.text || "Двойная атака не состоялась.");
}

// Возвращает true, если удалось отправить готовность участника.
export function requestBattleRoll(battle, actorID = myPlayerInfo?.id) {
    // Готовность засчитывается от конкретного участника. Общий экран может обслуживать обоих соперников.
    const playerID = Number(actorID);
    return sendtoServer("battleRoll", { roomID: battle.roomID, playerID }, playerID);
}

// Когда защитник принял решение, передаёт его серверу с номером боя. Значение не возвращает.
export function submitBattleDecision(battle, decision, actorID = myPlayerInfo?.id) {
    // Ответ защитника должен прийти через его учётную запись, даже если на устройстве несколько игроков.
    const playerID = Number(actorID);
    sendtoServer("battleDefenderDecision", { roomID: battle.roomID, decision, playerID }, playerID);
}

// Если участник хочет выйти из боя, просит сервер начать отступление. Значение не возвращает.
export function requestBattleRetreat(battle, actorID = myPlayerInfo?.id) {
    // Сначала просим отступление. Дальше сервер запросит подтверждение до изменения состава.
    const playerID = Number(actorID);
    sendtoServer("requestBattleRetreat", { roomID: battle.roomID, playerID }, playerID);
}

// После запроса противника отправляет согласие на отступление или отказ. Значение не возвращает.
export function respondBattleRetreat(battle, accept, actorID = myPlayerInfo?.id) {
    // Подтверждение и отказ относятся к уже открытой просьбе этого игрока.
    const playerID = Number(actorID);
    sendtoServer("respondBattleRetreat", { roomID: battle.roomID, accept: Boolean(accept), playerID }, playerID);
}

// Когда игрок решил, стрелять ли вслед, отправляет решение и возвращает признак отправки.
export function respondBattleBackshot(battle, shoot, actorID = myPlayerInfo?.id) {
    // Отправляем выбор стреляющей стороны. По результату отправки экран решит, нужно ли повторить запрос.
    const playerID = Number(actorID);
    return sendtoServer("respondBattleBackshot", { roomID: battle.roomID, shoot: Boolean(shoot), playerID }, playerID);
}

// После выбора пути отхода отправляет серверу номер территории для отряда. Значение не возвращает.
export function chooseBattleRetreat(battle, territoryID, actorID = myPlayerInfo?.id) {
    // Выбранная земля станет местом возвращения уцелевшей защиты.
    const playerID = Number(actorID);
    sendtoServer("chooseBattleRetreat", { roomID: battle.roomID, territoryID, playerID }, playerID);
}

// При выборе убежища для босса передаёт серверу выбранную территорию. Значение не возвращает.
export function chooseBossRetreat(battle, territoryID, actorID = myPlayerInfo?.id) {
    // Этот выбор перемещает только раненого босса. Остальной отряд уже размещён по результату боя.
    const playerID = Number(actorID);
    sendtoServer("chooseBossRetreat", { roomID: battle.roomID, territoryID, playerID }, playerID);
}

// Когда отступающему нужен выбор на карте, включает подсветку и возвращает true. Иначе возвращает false.
export function beginBattleMapChoice(battle, myPlayerId) {
    // Проверяем всех местных участников, поскольку выбирать на общей карте может и дополнительный аккаунт.
    let choice = null;
    const localIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (myPlayerId !== null && myPlayerId !== undefined) localIDs.add(Number(myPlayerId));

    // При отступлении защиты весь гарнизон получает один список допустимых соседей.
    if (battle.status === "await_retreat_destination"
        && localIDs.has(Number(battle.defenderID))) {
        // Запоминаем, что на карте надо выбрать путь отхода защитника из предложенного сервером списка.
        choice = { battle, kind: "defender", playerID: Number(battle.defenderID), options: (battle.retreatOptions ?? []).map(Number) };
    // При спасении боссов ищем личный список убежищ конкретного игрока.
    } else if (battle.status === "await_boss_retreat") {
        const pending = battle.pendingBossRetreat?.find(item => localIDs.has(Number(item.playerID)));
        // Если боссу нужно убежище, запоминаем владельца босса и разрешённые для отхода территории.
        if (pending) choice = { battle, kind: "boss", playerID: pending.playerID, options: (pending.options ?? []).map(Number) };
    }

    battleMapChoice = choice;
    // Пока игрок выбирает на карте, окно боя должно уступить место подсветке.
    if (choice?.options.length) {
        showBattleRetreatTargets(choice.options, choice.playerID);
        return true;
    }

    clearAllTerrTarget();
    // Если выбора для этого устройства нет, продолжаем обычный показ боя.
    return false;
}

// При обновлении боя согласует выбор на карте, окно боя и автоматические ответы с данными сервера. Значение не
// возвращает.
export function handleBattleUpdate(battle) {
    showBattleWindow(battle, myPlayerInfo?.id);
    // Автоматически запускаем только первый раунд с полицией. Дальше действует выбор каждого игрока.
    if (battle?.policeDefender && battle.status === "await_rolls" && !battle.currentRound && !battle.rounds?.length) {
        // Старт боя и повторное обновление карты могут прийти подряд. Ограничиваем автоматический запрос одним на
        // раунд.
        const rollerID = Number(battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID);
        if (!getDeviceAccounts().some(account => Number(account.playerID) === rollerID)
            && Number(myPlayerInfo?.id) !== rollerID) return;
        const key = battle.id;
        if (policeAutoRollRequests.has(key)) return;
        policeAutoRollRequests.add(key);
        // Если сообщение не ушло, разрешаем повторную попытку, чтобы бой не завис.
        const sent = requestBattleRoll(battle, rollerID);
        if (!sent) policeAutoRollRequests.delete(key);
    }
}






/*
============================================================
==========================  HIRE  ==========================
============================================================
*/

// При щелчке в фазе найма проверяет владельца, командиров и оставшиеся лимиты и открывает окно покупки. Значение
// не возвращает.
function terrClick_PhaseHire(terrID) {
    // Наём оплачивает ходящий игрок. Берём гарнизон, его карточку и покупки текущей фазы.
    const territoryID = Number(terrID);
    const territory = activeTerritoriesState?.find(item => Number(item.id) === territoryID);
    const activePlayerID = resolvedActivePlayerID();
    const playerInfo = activeGameState?.playersState?.find(item => Number(item.id) === activePlayerID);
    const currentHireArchive = Array.isArray(hireArchive) ? hireArchive : [];

    // Use the authoritative room player record, which is also used to draw the Boss token.
    // Нельзя нанять подкрепление на чужой земле, даже если на неё указывает прежняя подсветка.
    if (!territory || !playerInfo || Number(playerInfo.id) !== Number(myPlayerInfo?.id)
        || Number(territory.owner) !== activePlayerID) return;

    // Командиры дают право на наём там, где стоят. Только что нанятый генерал не открывает новый лимит в этот же
    // ход.
    const hasBossHere = Number(playerInfo.boss?.pos) === territoryID;
    const generals = Array.isArray(playerInfo.generals) ? playerInfo.generals : [];
    const hasGeneralHere = generals.some(general => Number(general.pos) === territoryID);
    const generalHiredHereThisTurn = currentHireArchive.some(hire => Number(hire?.terrID) === territoryID && hire?.general === true);
    const hasActiveGeneralHere = hasGeneralHere && !generalHiredHereThisTurn;

    // Без командира окно найма на этом участке не открывается.
    if (!hasBossHere && !hasGeneralHere) { return; }

    // Для лимита участка суммируем предыдущие покупки именно здесь.
    const banditsHiredOnThisTerritory = currentHireArchive
        .filter(hire => Number(hire?.terrID) === territoryID)
        .reduce((sum, hire) => sum + (Number(hire?.bandits) || 0), 0);
    // Для общего лимита складываем покупки по всем землям. Генералам положены отдельные ограничения.
    const totalHiredThisTurn = currentHireArchive.reduce((sum, hire) => sum + (Number(hire?.bandits) || 0), 0);
    const hasLessThan2Generals = generals.filter(general => general.pos !== null && general.pos !== undefined).length < 2;
    const generalAlreadyHiredThisTurn = currentHireArchive.some(hire => hire?.general === true);

    // Босс даёт лимит до 10 бандитов, существующий генерал — ещё до 5.
    // Босс даёт до десяти мест для найма, действующий генерал ещё пять.
    const territoryBanditLimit = (hasBossHere ? 10 : 0) + (hasActiveGeneralHere ? 5 : 0);
    // Вычитаем купленных отдельно из местного лимита и общего лимита в 15 человек за ход.
    const remainingTerritoryLimit = territoryBanditLimit - banditsHiredOnThisTerritory;
    const remainingTurnLimit = 15 - totalHiredThisTurn;
    // Доступно меньшее из двух чисел. Например, если на участке можно купить пять, а за ход осталось два,
    // предлагаем только двух.
    const remainingLimit = Math.max(0, Math.min(remainingTurnLimit, remainingTerritoryLimit));

    // Генерала можно нанять при боссе, если место свободно, общий предел не достигнут и в этот ход генерала ещё
    // не покупали.
    const hireInfo = {
        roomID: activeGameState.roomID,
        terrID: territoryID,
        playerID: activePlayerID,
        hireGeneral: hasBossHere && !hasGeneralHere && hasLessThan2Generals && !generalAlreadyHiredThisTurn,
        hireBandits: remainingLimit
    };

    // Если покупать больше нечего, не открываем пустое окно.
    if (hireInfo.hireGeneral || hireInfo.hireBandits > 0) { showHireWindow(hireInfo); }
}


// После подтверждения найма проверяет данные и отправляет их серверу. Возвращает признак отправки.
export function reqHire(gotHireInfo){ // called from GameScreen - modal Window
    // Принимаем заказ от нужного участника устройства и сверяем его с деньгами в текущей партии.
    const playerID = Number(gotHireInfo?.playerID ?? resolvedActivePlayerID());
    if (!Number.isFinite(playerID) || playerID !== Number(myPlayerInfo?.id)) return false;
    const player = activeGameState?.playersState?.find(item => Number(item.id) === playerID);
    // Стоимость бандитов зависит от количества, генерал оплачивается отдельно по правилам комнаты.
    const prices = activeGameState?.gameSettings?.prices ?? {};
    const availableMoney = Number(player?.balance?.playerMoney ?? player?.money) || 0;
    const cost = (Math.max(0, Number(gotHireInfo?.hireBandits) || 0) * Math.abs(Number(prices.banditsPrice) || 0)
        + Number(gotHireInfo?.hireGeneral === true) * Math.abs(Number(prices.generalsPrice) || 0)) * 2;
    // При нехватке денег оставляем возможность уменьшить заказ без отправки на сервер.
    if (cost > availableMoney) {
        alert("Недостаточно денег для выбранного найма.");
        return false;
    }
    // Только после успешной отправки можно считать, что заявка ушла на проверку.
    return sendtoServer("requestHire", { ...gotHireInfo, playerID }, playerID);
}


// После подтверждения покупки добавляет фигуры, обновляет деньги и историю найма на устройстве. Значение не
// возвращает.
export function updateHire(gotHireInfo){
    // Обновляем доступность отмены только у той комнаты, где прошёл наём.
    if (!activeGameState || Number(activeGameState.roomID) !== Number(gotHireInfo.roomID)) return;
    if (Object.hasOwn(gotHireInfo, "phaseUndo")) {
        activeGameState.activeTurn ??= {};
        activeGameState.activeTurn.phaseUndo = gotHireInfo.phaseUndo;
        updateRoomPhaseUndo(gotHireInfo.phaseUndo);
    }
    // Сначала находим игрока, чьи расходы и состав изменились. Он может быть соперником.
    const player = activeGameState.playersState?.find(pl => Number(pl.id) === Number(gotHireInfo.playerID));
    if (!player) return;
    player.balance = gotHireInfo.balance ?? player.balance;
    // Покупка относится к конкретному участку. Запись о ней позже уменьшит доступный там лимит.
    const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(gotHireInfo.terrID));
    const hireInfo = { terrID: Number(gotHireInfo.terrID) };
    // Новая фигура генерала хранится у владельца, её позиция указывает на место покупки.
    if (gotHireInfo.hireGeneral) {
        hireInfo.general = true;
        player.generals ??= [];
        player.generals.push({ pos: Number(gotHireInfo.terrID), active: true });
    }
    // Бандиты увеличивают гарнизон участка. Личные расходы и общая численность должны отражать ту же покупку.
    if (Number(gotHireInfo.hireBandits) > 0) {
        hireInfo.bandits = Number(gotHireInfo.hireBandits);
        if (territory) {
            territory.bandits = (Number(territory.bandits) || 0) + hireInfo.bandits;
            territory.activeBandits = (Number(territory.activeBandits) || 0) + hireInfo.bandits;
        }
    }
    hireArchive.push(hireInfo);
    // Обновляем кошелёк на панели только для открытого аккаунта.
    if (Number(myPlayerInfo?.id) === Number(player.id)) {
        myPlayerInfo = player;
        updateBossPanel(player);
    }
    // Показываем появление лишь тех фигур, которые сервер действительно добавил.
    if (Number(gotHireInfo.hireBandits) > 0) animation_hireBandits(gotHireInfo);
    if (gotHireInfo.hireGeneral === true) animation_hireGeneral(gotHireInfo);

}
