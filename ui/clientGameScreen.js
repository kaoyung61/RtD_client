import {askRoomState, askMapData} from "../clientRequestFromServer.js";
import {territoryOnClick} from "../clientGameLogic.js"
import { activeTerritoriesState, activeGameState } from "../clientGameLogic.js"
import { adminEditGame, adminReplaceQuest } from "../clientGameLogic.js";
import { isCurrentRoomAdmin } from "./clientShell.js";
import { getDeviceAccounts } from "../clientNetwork.js";
import { reqMoveFromTo, reqAttackFromTo, reqHire, askNextPhase,
    requestBattleRoll, requestBattleRetreat, respondBattleRetreat, respondBattleBackshot,
    beginBattleMapChoice, beginDoubleAttackSelection, respondDoubleAttack, chooseDoubleAttackGlory } from "../clientGameLogic.js"

const markerSize=200;
let scale = 1;
const autoBattleRollTimers = new Map();
const autoBattleRollByBattle = new Map();
const policeBackshotRecoveryRequests = new Set();
let lastAnimatedBattleRoundKey = null;
let lastPoliceTensionReportKey = null;
let battleRoundPresentationUntil = 0;
let battleRoundPresentationTimer = null;
let battleRoundMarkTimer = null;
let battleRoundResultTimer = null;
let lastAnimatedBackshotKey = null;
let battleBackshotPresentationUntil = 0;
let battleBackshotPresentationTimer = null;
let battleCompletionTimer = null;
let deferredBattleUpdate = null;
let pendingPoliceTensionReport = null;
let lastShownGloryWinner = null;
const shownBattleGloryAwards = new Set();
const shownDoubleAttackGloryChoices = new Set();
export let activeMapData;
const territoryPolygons = new Map();
const banditTokens = new Map();
export async function createGameScreen(){
    const gameScreen = document.getElementById("gameScreen");
    if(!gameScreen){
        console.error("gameScreen not found");
        return;
    }
    //gameScreen.style.display = "none";

    gameScreen.innerHTML = `
        <div id="background-container"></div>
        <div id="map-container">
            <img alt="Map" id="map-img">
            <svg width="100%" height="100%" id="polygonSvg">
                <defs>
                        <filter id="blur" x="-50%" y="-50%" width="300%" height="300%">
                            <feGaussianBlur in="SourceGraphic" stdDeviation="5" />
                        </filter>
                </defs>
            </svg>
        </div>

        <div id="bottom-container">
            <div id="buttons-container">
                <div id="BossPanel">
                    <div id="BossPanel_input"></div>
                </div>
                <div id="next-control">
                    <div id="GameStatus-text" aria-live="polite">Фаза</div>
                    <button id="next-btn" class="bottom-btn gameModalButton" disabled>Следующая фаза</button>
                </div>
            </div>

        </div>
    `;
    document.getElementById("next-btn").addEventListener("click", nextButtonClick);
    updateGameStatusText();
    // The map scaler needs a visible, laid-out container to compute non-zero dimensions.
    showGameScreen();

    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    let mapData = JSON.parse(localStorage.getItem("mapData_"+activeRoom.map));

    if (mapData) {
        // Connect to the active room
        createMap(mapData);
        // Refresh old cached maps that predate the prison-slot metadata.
        if (!Array.isArray(mapData.prison?.slots) || !mapData.prison.slots.length) {
            askMapData(activeRoom.map);
        }
    } else {
        // Ask for room selection
        askMapData(activeRoom.map);
    }
};

export function renderQuestCards(cards = []) {
    const panel = document.getElementById("questPanelCards");
    if (!panel) return;
    panel.replaceChildren();
    for (const card of cards) {
        const item = document.createElement("article");
        item.className = "quest-card";
        const title = document.createElement("strong");
        title.textContent = card.definition?.text ?? `Квест ${card.questId}`;
        const phase = document.createElement("small");
        phase.textContent = `Проверка: ${card.definition?.phase ?? "?"}`;
        item.append(title, phase);
        panel.append(item);
    }
}

function renderGloryLeaderboard(players = activeGameState?.playersState ?? []) {
    const panel = document.getElementById("gloryPanelPlayers");
    if (!panel) return;
    const sortedPlayers = [...players].sort((a, b) =>
        (Number(b.gloryPoints) || 0) - (Number(a.gloryPoints) || 0)
    );
    panel.replaceChildren();
    for (const player of sortedPlayers) {
        const row = document.createElement("div");
        row.className = "glory-player-row";
        row.style.setProperty("--glory-player-color", player.color || "#8b7652");
        const points = document.createElement("span");
        points.className = "glory-player-points";
        points.textContent = String(Math.max(0, Number(player.gloryPoints) || 0));
        const name = document.createElement("span");
        name.className = "glory-player-name";
        const nameText = document.createElement("span");
        nameText.textContent = player.name ?? `Игрок ${player.id}`;
        name.append(nameText);
        row.append(points, name);
        panel.append(row);
    }
}

export function showQuestCompletionPrompt(questCandidates, onAccept, onDecline, playerLabel = null) {
    document.getElementById("questCompletionOverlay")?.remove();
    document.getElementById("questCompletionWindow")?.remove();
    const candidates = Array.isArray(questCandidates) ? questCandidates : [{ questText: questCandidates }];

    const overlay = document.createElement("div");
    overlay.id = "questCompletionOverlay";
    overlay.className = "modal-overlay questCompletionOverlay";
    const modal = document.createElement("section");
    modal.id = "questCompletionWindow";
    modal.className = "modalWindow questCompletionWindow";
    const title = document.createElement("h2");
    title.textContent = candidates.length > 1 ? "Выполнено несколько квестов" : "Квест выполнен";
    if (playerLabel) {
        const player = document.createElement("small");
        player.className = "questCompletionPlayer";
        player.textContent = playerLabel;
        modal.append(title, player);
    } else {
        modal.append(title);
    }
    const question = document.createElement("p");
    question.textContent = candidates.length > 1
        ? "Отметьте квесты, которые хотите предъявить. По умолчанию выбраны все."
        : "Засчитать этот квест и получить очко славы?";
    const choices = document.createElement("div");
    choices.className = "questCompletionChoices";
    const selected = new Set(candidates.map((_, index) => index));
    candidates.forEach((candidate, index) => {
        const label = document.createElement("label");
        label.className = "questCompletionChoice";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;
        checkbox.addEventListener("change", () => {
            if (checkbox.checked) selected.add(index);
            else selected.delete(index);
        });
        const text = document.createElement("span");
        text.textContent = candidate.card?.definition?.text
            ?? candidate.questText
            ?? ("Квест " + (candidate.card?.questId ?? ""));
        label.append(checkbox, text);
        choices.append(label);
    });
    const actions = document.createElement("div");
    actions.className = "questCompletionActions";
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = "gameModalButton";
    accept.textContent = "Предъявить отмеченные";
    const decline = document.createElement("button");
    decline.type = "button";
    decline.className = "gameModalButton gameModalButtonSecondary";
    decline.textContent = "Не использовать квест";
    actions.append(accept, decline);
    modal.append(question, choices, actions);

    let finished = false;
    const close = callback => {
        if (finished) return;
        finished = true;
        overlay.remove();
        modal.remove();
        callback?.();
    };
    accept.addEventListener("click", () => {
        close(() => onAccept?.([...selected].sort((a, b) => a - b).map(index => candidates[index])));
    });
    decline.addEventListener("click", () => close(onDecline));
    overlay.addEventListener("click", () => close(onDecline));
    modal.addEventListener("click", event => event.stopPropagation());
    document.body.append(overlay, modal);
}

export function actionButtonClick() {
    actionClick();
}

export function nextButtonClick() {
    askNextPhase();
}



export function showGameScreen(){
    document.getElementById("gameScreen").style.display = "block";
    document.getElementById("startScreen").style.display = "none";
}

function scalePolygonPoints(points, scaleFactor) {
    return points.map(([x, y]) => [
        x * scaleFactor,
        y * scaleFactor
    ]);
}

function colorPolygon(terrID,r,g,b,a){
	let terrPolygon=territoryPolygons.get(Number(terrID)) ?? document.getElementById('t_'+terrID+'_plg');
	if (!terrPolygon) return;
	let colorPen="rgba("+r+", "+g+", "+b+", "+a/3+")";
	let colorFill="rgba("+r+", "+g+", "+b+", "+a+")";
	terrPolygon.setAttribute("fill", colorFill); // Прозрачная заливка
	terrPolygon.setAttribute("stroke", colorPen); // Черный контур
	terrPolygon.setAttribute("filter", "url(#blur)"); // Применение фильтра размытия
	terrPolygon.setAttribute("pointer-events", "all");
};

function updateTerritory(territoryId, playerRGBcolor, banditsCount) {
	const object = banditTokens.get(Number(territoryId)) ?? document.getElementById(`t_${territoryId}_bandit`);
	if (!object) return;

	const colorFill = `rgba(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b}, 1)`;
	const brightness = (playerRGBcolor.r * 299 + playerRGBcolor.g * 587 + playerRGBcolor.b * 114) / 1000;
	const contrastColor = brightness < 128 ? "white" : "black";
	for (const element of object.children) {
		if (element.tagName.toLowerCase() === "text") continue;
		element.setAttribute("fill", colorFill);
		element.setAttribute("stroke", "black");
	}

	/*
    if (type === "boss" || type === "general") {
		elements[1].setAttribute("stroke", contrastColor);
	}
    */

	const text = object.querySelector("text");
	if (text) text.setAttribute("fill", contrastColor);
    if (text) text.textContent=banditsCount;
}

function createBanditToken(territoryId, x, y,size) {
	const svg = document.getElementById("polygonSvg");
	const id = `t_${territoryId}_bandit`;

	let element = document.getElementById(id);
	if (element) element.remove();


	const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
	g.setAttribute("id", id);
	g.setAttribute("class", "map-object");
	g.setAttribute("transform", `translate(${x} ${y})`);
	g.setAttribute("pointer-events", "none");

	let shape;
    shape = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    shape.setAttribute("r", size);
	shape.setAttribute("fill", "white");
	shape.setAttribute("stroke", "black");
	shape.setAttribute("stroke-width", "2");
    g.appendChild(shape);

    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
	label.setAttribute("x", "0");
	label.setAttribute("y", "0");
	label.setAttribute("text-anchor", "middle");
	label.setAttribute("dominant-baseline", "central");
    label.setAttribute("font-size", size*.8);
	label.textContent = "*";
	g.appendChild(label);

	svg.appendChild(g);
    banditTokens.set(Number(territoryId), g);

	//return g;
}

function createBossToken(playerId, playerRGBcolor,size) {
	const svg = document.getElementById("polygonSvg");
	const id = `p_${playerId}_boss`;

	let element = document.getElementById(id);
	if (element) element.remove();


	const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
	g.setAttribute("id", id);
	g.setAttribute("class", "map-object");
	g.setAttribute("transform", `translate(${500} ${500})`);
	g.setAttribute("pointer-events", "none");

	let shape;
    const hexSize = size *1.3;
    shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    const points = [
        [0, -hexSize],
        [hexSize * 0.866, -hexSize * 0.5],
        [hexSize * 0.866, hexSize * 0.5],
        [0, hexSize],
        [-hexSize * 0.866, hexSize * 0.5],
        [-hexSize * 0.866, -hexSize * 0.5]
    ];
    shape.setAttribute("points", points.map(p => p.join(",")).join(" "));
    shape.setAttribute("fill", `rgb(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b}, 1)`);
    //shape.setAttribute("fill", "white");
    shape.setAttribute("stroke", "black");
    shape.setAttribute("stroke-width", "2");


    const s = size*.8;
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "0");
    circle.setAttribute("cy", "0");
    circle.setAttribute("r", s);
    //circle.setAttribute("fill", `rgb(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b},1)`);
    circle.setAttribute("fill", "white");
    circle.setAttribute("stroke", "black");
    circle.setAttribute("stroke-width", "2");


    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
	label.setAttribute("x", "0");
	label.setAttribute("y", "0");
	label.setAttribute("text-anchor", "middle");
	label.setAttribute("dominant-baseline", "central");
    label.setAttribute("font-size", size);
	label.textContent = "B";


	g.appendChild(shape);
    g.appendChild(circle);
	g.appendChild(label);

	svg.appendChild(g);

	//return g;
}

function createGeneralToken(playerId, playerRGBcolor, size, index, { police = false } = {}) {
    const svg = document.getElementById("polygonSvg");
    const id = `p_${playerId}_general_${index}`;

    let element = document.getElementById(id);
    if (element) element.remove();

    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("id", id);
    g.setAttribute("class", "map-object");
    g.setAttribute("pointer-events", "none");

    const sCircle = size * 1.1;
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("r", sCircle);
    circle.setAttribute("fill", "white");
    circle.setAttribute("stroke", "black");
    circle.setAttribute("stroke-width", "2");

    const hexSize = size * .8;
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    const points = [[0,-hexSize],[hexSize*.866,-hexSize*.5],[hexSize*.866,hexSize*.5],[0,hexSize],[-hexSize*.866,hexSize*.5],[-hexSize*.866,-hexSize*.5]];
    shape.setAttribute("points", points.map(p => p.join(",")).join(" "));
    shape.setAttribute("fill", police ? "black" : `rgb(${playerRGBcolor.r},${playerRGBcolor.g},${playerRGBcolor.b})`);
    shape.setAttribute("stroke", "black");
    shape.setAttribute("stroke-width", "2");

    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("dominant-baseline", "central");
    label.setAttribute("font-size", size * .8);
    if (police) label.setAttribute("fill", "white");
    label.textContent = "G";

    g.append(circle, shape, label);
    svg.appendChild(g);

    return g;
}

export function createMap(mapData) {
    activeMapData=mapData;
    territoryPolygons.clear(); banditTokens.clear();

    document.getElementById("map-img").src = "img/MapImg/" + mapData.mapImage;
    let mapSize = mapData.mapSize;
    //console.log(document.getElementById("map-container").clientHeight);
    //console.log(document.getElementById("map-img").clientHeight);
    //console.log(document.getElementById("map-img").style);
    let scaleH = document.getElementById("map-container").clientHeight/mapSize[1];
    let scaleW = document.getElementById("map-container").clientWidth/mapSize[0];
    scale = Math.max(scaleH, scaleW);
    //console.log("[FUNC] createMap scale=",scale);

    const mapWidth = mapSize[0] * scale;
    const mapHeight = mapSize[1] * scale;

    const mapImg = document.getElementById("map-img");
    const polygonSVG = document.getElementById("polygonSvg");

    mapImg.style.width = `${mapWidth}px`;
    mapImg.style.height = `${mapHeight}px`;

    polygonSVG.style.width = `${mapWidth}px`;
    polygonSVG.style.height = `${mapHeight}px`;

    /*mapData.territories: array von
    {"id":11,      "region":1,

    "border":[[5775,1007],[3565,990],[3446,421],[3306,51],[5214,51]],
    "neighbors":[12,13,21,25],

    "bandits":[4482,537],  "boss":[3836,430],  "generals":[5061,618]
    }
    */



	//создаем полигон, который и будет отображать территорию на карте
	// Находим SVG внутри map-container
	const svg = document.getElementById("polygonSvg");
	// Проходим по массиву данных и создаем полигоны

	mapData.territories.forEach(territory => {
			var element = document.getElementById('t_'+territory.id+'_plg');
			if (element) {element.parentNode.removeChild(element);}

			const polygon = document.createElementNS("http://www.w3.org/2000/svg", "polygon");

			// Устанавливаем атрибуты для полигона
			polygon.setAttribute("id", 't_'+territory.id + '_plg');
			polygon.setAttribute("points", scalePolygonPoints(territory.border, scale)); // Координаты точек
			polygon.setAttribute("fill", "rgba(0, 0, 0, 0)"); // Прозрачная заливка
			polygon.setAttribute("stroke", "rgba(0, 0, 0, 0)"); // Прозрачный контур
			polygon.setAttribute("stroke-width", "10"); // Толщина контура
			polygon.addEventListener("click", event => {
				event.stopPropagation();
				polygonClick(Number(territory.id));
			});

			// Добавляем полигон в SVG после завершения обработки
			svg.appendChild(polygon);
            territoryPolygons.set(Number(territory.id), polygon);
			//colorPolygon(territory.id, 0, 0, 0, 0);
    });

    //const markerSize=200;

    //create Bandits, Boss and General
    mapData.territories.forEach(territory => {
        var element = document.getElementById('t_'+territory.id+'_bandit');
        if (element) {element.parentNode.removeChild(element);}
        createBanditToken(territory.id, territory.bandits[0]*scale, territory.bandits[1]*scale, markerSize*scale*1.2)
        let startColor={r:100,g:100,b:100};
        updateTerritory(territory.id,startColor,"-");
        //console.log(territory);
    });

    /*
    mapData.territories.forEach(territory => {
        var element = document.getElementById('t_'+territory.id+'_general');
        if (element) {element.parentNode.removeChild(element);}
        createMapObject("general", territory.id, territory.generals[0]*scale, territory.generals[1]*scale,markerSize*scale);
        document.querySelector("#"+'t_'+territory.id+"_general text").textContent = "G";
        colorMapObject("general", territory.id,100,100,100,1);

    });

    mapData.territories.forEach(territory => {
        var element = document.getElementById('t_'+territory.id+'_boss');
        if (element) {element.parentNode.removeChild(element);}
        createMapObject("boss", territory.id, territory.boss[0]*scale, territory.boss[1]*scale, markerSize*scale)
        document.querySelector("#"+'t_'+territory.id+"_boss text").textContent = "B";
        colorMapObject("boss", territory.id,100,100,100,1);
    });
    */


    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    askRoomState(activeRoom.id);
    showGameScreen()
};

function polygonClick(terrID){ territoryOnClick(terrID);}

function hexToRgb(hex) {
  var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? {
    r: parseInt(result[1], 16),
    g: parseInt(result[2], 16),
    b: parseInt(result[3], 16)
  } : null;
}

export function drawRoomState(territoriesState, playersState) {
    // Здесь вы можете обновить интерфейс игры на основе состояния комнаты
    //console.log("Updating game interface with room state:");
    //console.log(RoomState);


    //let playersState = RoomState.playerState;
    //let territoriesState = RoomState.territoriesState;


    let policeColor={r:0,g:0,b:0}
    let noOneColor={r:250,g:250,b:250}
    // update Territories
    territoriesState.forEach(territory => {
        //update Banditcolor and Bandit count
        // // territory.owner: 0=nobody, -1=police 15, -2= police 30
        const banditToken = banditTokens.get(Number(territory.id));
        if (!banditToken) return;
        banditToken.style.display = "";
        if (Number(territory.owner) === -1) {
            updateTerritory(territory.id, policeColor, Number(territory.bandits) || 15);
        } else if (Number(territory.owner) === -2){
            updateTerritory(territory.id, policeColor, Number(territory.bandits) || 30);
        } else if (Number(territory.owner) === 0){
            updateTerritory(territory.id,noOneColor,"-");
            banditToken.style.display = "none";
        }else {
        const owner = playersState.find(p => Number(p.id) === Number(territory.owner));
        let ownerColor = hexToRgb(owner?.color ?? "#777777");
        updateTerritory(territory.id,ownerColor,territory.bandits);
        }
    });

    // Police generals are fixed black leaders stationed on police territories.
    const activePoliceTerritories = new Set(territoriesState
        .filter(territory => (Number(territory.owner) === -1 || Number(territory.owner) === -2)
        )
        .map(territory => Number(territory.id)));
    territoriesState.forEach(territory => {
        const tokenID = `t_${territory.id}_police_general`;
        if (!activePoliceTerritories.has(Number(territory.id))) {
            document.getElementById(tokenID)?.remove();
            return;
        }
        const position = activeMapData?.territories.find(item => Number(item.id) === Number(territory.id))?.generals;
        if (!position) return;
        let token = document.getElementById(tokenID);
        if (!token) token = createGeneralToken(`police_${territory.id}`, { r: 0, g: 0, b: 0 }, markerSize * scale, "station", { police: true });
        token.id = tokenID;
        token.setAttribute("transform", `translate(${position[0] * scale} ${position[1] * scale})`);
        token.style.display = "";
    });
    playersState.forEach(player => {
        const color = hexToRgb(player.color ?? "#777777");
        if (!color) return;
        const boss = document.getElementById(`p_${player.id}_boss`);
        if (boss) boss.querySelector("polygon")?.setAttribute("fill", `rgb(${color.r},${color.g},${color.b})`);
        document.querySelectorAll(`[id^="p_${player.id}_general_"] polygon`).forEach(shape => {
            shape.setAttribute("fill", `rgb(${color.r},${color.g},${color.b})`);
        });
    });

    //console.log(playersState);
    //update BossTocken and General Tocken
    const playerOrder = activeGameState?.gameSettings?.playerOrder ?? [];
    const playerSlotById = new Map(playerOrder.map((id, index) => [Number(id), index]));
    playersState.forEach((player, playerIndex) => {
        const playerSlot = playerSlotById.get(Number(player.id)) ?? playerIndex;
        const slot = activeMapData?.prison?.slots?.[playerSlot];
        const prisoners = Array.isArray(player.prisoners) ? player.prisoners : [];
        const jailedGeneralIds = new Set(prisoners.flatMap(batch => batch.generalIds ?? []).map(String));
        const bossInPrison = Boolean(player.boss?.inPrison || prisoners.some(batch => batch.boss));
        const bossTokenID = `p_${player.id}_boss`;
        if (bossInPrison && slot?.boss) {
            if (!document.getElementById(bossTokenID)) createBossToken(player.id, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, markerSize*scale);
            document.getElementById(bossTokenID)?.setAttribute("transform", `translate(${slot.boss[0]*scale} ${slot.boss[1]*scale})`);
        } else if (player.boss?.pos !== null && player.boss?.pos !== undefined) {
            if (!document.getElementById(bossTokenID)) createBossToken(player.id, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, markerSize*scale);
            const bossPosition = activeMapData.territories.find(ter => Number(ter.id) === Number(player.boss.pos))?.boss;
            const bossToken = document.getElementById(bossTokenID);
            if (bossPosition && bossToken) bossToken.setAttribute("transform",`translate(${bossPosition[0]*scale} ${bossPosition[1]*scale})`);
        } else {
            document.getElementById(bossTokenID)?.remove();
        }

        //console.log(activeMapData);

        const generals = Array.isArray(player.generals) ? player.generals : [];
        let jailedGeneralIndex = 0;
        generals.forEach((general, index) => {
            //console.log ("Player ",player.id," general ",index, "on ",generalPos);
            let generalPos = general.pos;
            const id = `p_${player.id}_general_${index + 1}`;
            let token = document.getElementById(id);
            if (!token) token = createGeneralToken(player.id, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, markerSize*scale, index + 1);
            const isJailed = Boolean(general.inPrison || jailedGeneralIds.has(String(general.id)));
            const prisonPosition = isJailed ? slot?.generals?.[jailedGeneralIndex++] : null;
            const position = prisonPosition ?? activeMapData.territories.find(ter => Number(ter.id) === Number(generalPos))?.generals;
            if (position) {
                token.setAttribute("transform", `translate(${position[0]*scale} ${position[1]*scale})`);
                token.style.display = "";
            } else {
                token.style.display = "none";
            }

        });

        document.querySelectorAll(`[id^="p_${player.id}_general_"]`).forEach(token => {
            const generalID = Number(token.id.split("_").pop());
            if (generalID > generals.length) token.remove();
        });
    });

    drawPrisonMarkers(playersState);
    orderUnitLayers(playersState);

}

function drawPrisonMarkers(playersState = []) {
    const svg = document.getElementById("polygonSvg");
    const prison = activeMapData?.prison;
    if (!svg) return;
    let layer = document.getElementById("prisonBanditTokens");
    if (!layer) {
        layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
        layer.id = "prisonBanditTokens";
        svg.appendChild(layer);
    }
    layer.replaceChildren();

    const playerOrder = activeGameState?.gameSettings?.playerOrder ?? [];
    const playerSlotById = new Map(playerOrder.map((id, index) => [Number(id), index]));
    playersState.forEach((player, playerIndex) => {
        const playerSlot = playerSlotById.get(Number(player.id)) ?? playerIndex;
        const slot = prison?.slots?.[playerSlot];
        if (!slot?.bandits) return;
        const count = (player.prisoners ?? []).reduce((sum, batch) => sum + (Number(batch.bandits) || 0), 0);
        if (!count) return;

        const tokenId = `t_prison_${player.id}_bandit`;
        let token = document.getElementById(tokenId);
        if (!token) {
            createBanditToken(`prison_${player.id}`, slot.bandits[0]*scale, slot.bandits[1]*scale, markerSize*scale*1.2);
            token = document.getElementById(tokenId);
        }
        if (!token) return;
        token.setAttribute("transform", `translate(${slot.bandits[0]*scale} ${slot.bandits[1]*scale})`);
        updateTerritory(`prison_${player.id}`, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, count);
        token.style.display = "";
        layer.appendChild(token);
    });
}

function orderUnitLayers(playersState = []) {
    const svg = document.getElementById("polygonSvg");
    if (!svg) return;
    // Later SVG siblings paint on top: bosses, generals, then prison bandit counters.
    playersState.forEach(player => {
        const boss = document.getElementById(`p_${player.id}_boss`);
        if (boss) svg.appendChild(boss);
    });
    playersState.forEach(player => {
        document.querySelectorAll(`[id^="p_${player.id}_general_"]`).forEach(token => svg.appendChild(token));
    });
    document.querySelectorAll('[id$="_police_general"]').forEach(token => svg.appendChild(token));
    const banditLayer = document.getElementById("prisonBanditTokens");
    if (banditLayer) svg.appendChild(banditLayer);
}




export function updateBossPanel(PlayerInfo){
    if (!PlayerInfo) return;
    // Обновление информации о боссе
    /*let playerBandits=0;
    let playerTerritories =0;
    let playerMonopoly=0;

    activeTerritoriesState.forEach(territory => {
        if (territory.owner === PlayerInfo.id) {
            playerTerritories += 1;
            playerBandits += territory.bandits;
        }
    });

    let playerMoneyNextMove = playerTerritories*50 + playerMonopoly*100 - playerBandits*20 - PlayerInfo.generals.length*40
    */
    //console.log(PlayerInfo);
    const balance = PlayerInfo.balance && !Array.isArray(PlayerInfo.balance) ? PlayerInfo.balance : {};
    const ownedTerritories = activeGameState?.territoriesState?.filter(territory => Number(territory.owner) === Number(PlayerInfo.id)) ?? [];
    const prices = activeGameState?.gameSettings?.prices ?? {};
    const regions = new Map();
    for (const territory of activeGameState?.territoriesState ?? []) {
        const group = regions.get(territory.region) ?? { total: 0, owned: 0 };
        group.total += 1;
        if (Number(territory.owner) === Number(PlayerInfo.id)) group.owned += 1;
        regions.set(territory.region, group);
    }
    const calculatedMonopoly = [...regions.values()].filter(group => group.total > 0 && group.owned === group.total).length;
    const playerTerritories = ownedTerritories.length;
    const playerBandits = ownedTerritories.reduce((sum, territory) => sum + (Number(territory.bandits) || 0), 0)
        + (PlayerInfo.prisoners ?? []).reduce((sum, batch) => sum + (Number(batch.bandits) || 0), 0);
    const playerGenerals = PlayerInfo.generals?.length ?? 0;
    const setup = activeGameState?.gameState?.setup;
    const setupInProgress = Boolean(setup && setup.stage !== "complete");
    const forecastBandits = setupInProgress
        ? Math.max(playerBandits, Math.max(0, Number(setup.initialBandits) || 0))
        : playerBandits;
    const forecastGenerals = setupInProgress ? Math.max(playerGenerals, 1) : playerGenerals;
    const playerMonopoly = calculatedMonopoly;
    const legalIncome = Number(balance.legalIncome ?? 200);
    const playerMoneyNextMove = (
        playerTerritories * (Number(prices.territoriesPrice) || 0)
        + playerMonopoly * (Number(prices.monopolyPrice) || 0)
        + legalIncome
        + forecastBandits * (Number(prices.banditsPrice) || 0)
        + forecastGenerals * (Number(prices.generalsPrice) || 0)
    );
    const playerMoney = Number(balance.playerMoney ?? PlayerInfo.money ?? 0);
    PlayerInfo.balance = {
        ...balance,
        playerMoney,
        playerMoneyNextMove,
        playerTerritories,
        playerMonopoly,
        playerBandits,
        playerGenerals
    };

    let nextMoveSign;
    if (playerMoneyNextMove>0) {nextMoveSign='+'}else {nextMoveSign=''}
    ///nextMoveSign ="";
    let money = playerMoney.toString();
    money = money.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    //console.log(money)
    let nextMoveMoney=playerMoneyNextMove.toString();
    nextMoveMoney=nextMoveMoney.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

    let bossPanel = document.getElementById('BossPanel');
    bossPanel.innerHTML = `
        <div class="boss-column" id="boss-column-left">
            <div id="boss-name">Игрок: ${PlayerInfo.name}</div>
            <div id="boss-life">Жизни босса: ${PlayerInfo.life}</div>
            <div id="boss-money">Баланс: ${money} 000 $</div>
            <div id="boss-next">След. ход: ${nextMoveSign} ${nextMoveMoney} 000 $</div>
        </div>
    `;
    renderGameStatus(PlayerInfo, { playerTerritories, playerMonopoly, playerBandits, playerGenerals });
    renderGloryLeaderboard();
    showGloryVictory(activeGameState?.gameState?.gameResult ?? activeGameState?.gameState?.gloryWinner);
};

function renderGameStatus(player, stats) {
    const playerContent = document.getElementById("statusPlayerContent");
    const policeContent = document.getElementById("statusPoliceContent");
    if (!playerContent || !policeContent) return;
    const target = Math.max(1, Math.floor(Number(activeGameState?.gameSettings?.gloryToWin) || 10));
    const glory = Math.max(0, Number(player.gloryPoints) || 0);
    playerContent.innerHTML = `
        <h2>${player.name ?? `Игрок ${player.id}`}</h2>
        <div class="statusGrid">
            <div><span>Территории</span><strong>${stats.playerTerritories}</strong></div>
            <div><span>Монополии</span><strong>${stats.playerMonopoly}</strong></div>
            <div><span>Бандиты</span><strong>${stats.playerBandits}</strong></div>
            <div><span>Генералы</span><strong>${stats.playerGenerals}</strong></div>
            <div class="statusWide"><span>Очки славы</span><strong>${glory} / ${target}</strong></div>
        </div>`;

    const gameState = activeGameState?.gameState ?? {};
    const settings = activeGameState?.gameSettings ?? {};
    const territories = activeGameState?.territoriesState ?? [];
    const policeCount = territories.filter(item => Number(item.owner) === -1 || Number(item.owner) === -2).length;
    const playerCount = Math.max(1, Math.floor(Number(settings.initialPlayerCount)
        || new Set((settings.playerOrder ?? []).map(Number)).size || (activeGameState?.playersState?.length ?? 1)));
    const configuredDefeatLimit = Number(settings.policeDefeatLimit);
    const defeatLimit = settings.policeDefeatLimitMode === "manual" && Number.isFinite(configuredDefeatLimit)
        ? Math.max(1, Math.floor(configuredDefeatLimit)) : (3 * playerCount) - 1;
    const raidThreshold = Math.max(1, Number(settings.policeRaid) || 5);
    const currentLevel = Math.max(0, Number(gameState.policeLevel) || 0);
    const remaining = Math.max(0, raidThreshold - currentLevel);
    policeContent.innerHTML = `
        <h2>Полиция</h2>
        <div class="statusGrid">
            <div><span>Уровень полиции</span><strong>${currentLevel} / ${raidThreshold}</strong></div>
            <div><span>До рейда</span><strong>${remaining} ${remaining === 1 ? "пункт" : remaining >= 2 && remaining <= 4 ? "пункта" : "пунктов"}</strong></div>
            <div class="statusWide"><span>Территории полиции</span><strong>${policeCount}</strong></div>
            <div class="statusWide"><span>Поражение при ${defeatLimit} территориях · осталось занять</span><strong>${Math.max(0, defeatLimit - policeCount)}</strong></div>
        </div>`;
}

function showGloryVictory(result) {
    if (!result) {
        lastShownGloryWinner = null;
        document.getElementById("gloryVictoryOverlay")?.remove();
        document.getElementById("gloryVictoryWindow")?.remove();
        return;
    }
    const winner = result.winner ?? result;
    const resultType = result.type ?? (winner?.playerID ? "glory_threshold" : "");
    const winnerKey = `${activeGameState?.roomID ?? "room"}:${resultType}:${winner?.playerID ?? "none"}`;
    if (lastShownGloryWinner === winnerKey) return;
    lastShownGloryWinner = winnerKey;
    document.getElementById("gloryVictoryOverlay")?.remove();
    document.getElementById("gloryVictoryWindow")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "gloryVictoryOverlay";
    overlay.className = "modal-overlay gloryVictoryOverlay";
    const modal = document.createElement("section");
    modal.id = "gloryVictoryWindow";
    modal.className = "modalWindow gloryVictoryWindow";
    modal.innerHTML = `<h2>Игра окончена</h2><p id="gloryVictoryMessage"></p><button type="button">Закрыть</button>`;
    let message;
    if (resultType === "police_overrun") {
        message = `Поражение: полиции стало ${result.policeCount} при пороге ${result.policeLimit}.`;
    } else if (resultType === "police_eliminated") {
        message = `${winner.playerName ?? `Игрок ${winner.playerID}`} победил: полиция уничтожена. У него ${winner.gloryPoints} Очков Славы.`;
    } else {
        message = `${winner.playerName ?? `Игрок ${winner.playerID}`} набрал ${winner.gloryPoints} Очков Славы и достиг порога победы ${winner.target ?? 10}.`;
    }
    modal.querySelector("#gloryVictoryMessage").textContent = message;
    const close = () => { overlay.remove(); modal.remove(); };
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("button").addEventListener("click", close);
    document.body.append(overlay, modal);
}


export function updateGameStatusText(playerText) {
    const gameStatusText = document.getElementById("GameStatus-text");
    const nextButton = document.getElementById("next-btn");
    const gameState = activeGameState?.gameState;
    const players = activeGameState?.playersState ?? [];
    const rawActivePlayerID = Number(gameState?.activePlayer);
    let activePlayer = players.find(item => Number(item.id) === rawActivePlayerID);
    if (!activePlayer) {
        const order = activeGameState?.gameSettings?.playerOrder ?? [];
        if (Number.isInteger(rawActivePlayerID) && rawActivePlayerID >= 1 && rawActivePlayerID <= order.length) {
            activePlayer = players.find(item => Number(item.id) === Number(order[rawActivePlayerID - 1]));
        }
    }
    const localPlayerIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    const selectedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    const devicePlayer = players.find(item => Number(item.id) === selectedPlayerID)
        ?? players.find(item => localPlayerIDs.has(Number(item.id)));
    const deviceStatus = document.querySelector(".deviceTopBarStatus");
    if (deviceStatus) deviceStatus.textContent = devicePlayer ? `Игрок: ${devicePlayer.name}` : "";
    const setupPending = Boolean(gameState?.setup && gameState.setup.stage !== "complete");
    const gameFinished = Boolean(gameState?.gameResult || gameState?.gloryWinner);
    if (nextButton) {
        nextButton.disabled = !activePlayer || !localPlayerIDs.has(Number(activePlayer.id)) || setupPending || gameFinished;
        if (gameFinished) {
            nextButton.textContent = "";
        } else {
            const phaseOrder = activeGameState?.gameSettings?.phaseOrder ?? ["balance", "move", "attack", "police", "hire"];
            const phaseIndex = typeof gameState?.activePhase === "number"
                ? gameState.activePhase : phaseOrder.indexOf(gameState?.activePhase);
            const nextPhase = phaseIndex >= 0 ? phaseOrder[phaseIndex + 1] : null;
            const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём", setup: "Расстановка" };
            nextButton.textContent = !setupPending && phaseIndex === phaseOrder.length - 1
                ? "Завершить свой ход"
                : nextPhase ? `Следующая фаза: ${phaseLabels[nextPhase] ?? nextPhase}` : "Следующая фаза";
        }
    }
    if (gameState?.gameResult || gameState?.gloryWinner) {
        const result = gameState.gameResult;
        const winner = result?.winner ?? gameState.gloryWinner;
        const label = result?.type === "police_overrun" ? "поражение: полиции слишком много"
            : winner?.playerName ?? `победил игрок ${winner?.playerID}`;
        if (gameStatusText) {
            gameStatusText.textContent = devicePlayer ? `Игрок: ${devicePlayer.name}` : "";
            gameStatusText.style.color = players.find(item => Number(item.id) === Number(winner?.playerID))?.color || "var(--jbg-gold)";
        }
        return;
    }
    const phase = typeof gameState?.activePhase === "number"
        ? activeGameState?.gameSettings?.phaseOrder?.[gameState.activePhase] : gameState?.activePhase;
    const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём", setup: "Расстановка" };
    const phaseLabel = gameState?.activePhase !== undefined ? (phaseLabels[phase] ?? phase ?? "Ход") : "Ход";
    const setupInProgress = Boolean(gameState?.setup && gameState.setup.stage !== "complete");
    const label = activePlayer
        ? `Игрок: ${activePlayer.name} · Активная фаза: ${setupInProgress ? "Расстановка" : phaseLabels[phase] ?? phase ?? "Ход"}`
        : "";
    if (gameStatusText) {
        gameStatusText.textContent = label;
        gameStatusText.style.color = activePlayer?.color || "#d8c9a6";
    }
}

export function showAdminGameEditor() {
    if (!isCurrentRoomAdmin() || !activeGameState) return;
    document.getElementById("adminGameEditorOverlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "adminGameEditorOverlay";
    overlay.className = "modal-overlay";
    const modal = document.createElement("section");
    modal.className = "modalWindow adminGameEditor";
    const players = activeGameState.playersState ?? [];
    const territories = (activeGameState.territoriesState ?? []).filter(item => Number(item.id) > 0);
    const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
    const options = items => items.map(item => `<option value="${esc(item.id)}">${esc(item.name ?? `Территория ${item.id}`)}</option>`).join("");
    const phases = activeGameState.gameSettings?.phaseOrder ?? [];
    modal.innerHTML = `<h2>Редактор игры</h2>
        <label>Что изменить<select id="adminEditKind"><option value="player">Игрок</option><option value="territory">Территория</option><option value="game">Параметры игры</option><option value="quest">Квест игрока</option></select></label>
        <label class="adminEditPlayerField">Игрок<select id="adminEditPlayer">${options(players)}</select></label>
        <label class="adminEditTerritoryField" hidden>Территория<select id="adminEditTerritory">${options(territories)}</select></label>
        <div id="adminEditPlayerFields" class="adminEditFields">
            <label>Деньги<input id="adminEditMoney" type="number" step="1"></label>
            <label>Очки славы<input id="adminEditGlory" type="number" min="0" step="1"></label>
            <label>Положение босса<select id="adminEditBoss" required></select></label>
            <label>Жизни босса<input id="adminEditBossLife" type="number" min="1" max="100" step="1" required></label>
            <label>Бандиты в тюрьме<input id="adminEditPrisoners" type="number" min="0" step="1"></label>
            <label>Игрок выбыл<select id="adminEditEliminated"><option value="false">Нет</option><option value="true">Да</option></select></label>
            <fieldset class="adminEditGeneralGroup"><legend>Генералы</legend><div id="adminEditGenerals" class="adminEditGeneralRows"></div><button type="button" id="adminEditAddGeneral">Добавить генерала</button></fieldset>
        </div>
        <div id="adminEditTerritoryFields" class="adminEditFields" hidden>
            <label>Владелец<select id="adminEditOwner"><option value="0">Свободна</option><option value="-1">Полиция</option><option value="-2">Департамент</option>${players.map(player => `<option value="${esc(player.id)}">${esc(player.name)}</option>`).join("")}</select></label>
            <label>Бандиты<input id="adminEditBandits" type="number" min="0" step="1"></label>
            <label>Активные бандиты<input id="adminEditActiveBandits" type="number" min="0" step="1"></label>
            <label>Район<input id="adminEditRegion" type="number" min="1" step="1"></label>
        </div>
        <div id="adminEditGameFields" class="adminEditFields" hidden>
            <label>Уровень полиции<input id="adminEditPolice" type="number" min="0" step="1"></label>
            <label>Активная фаза<select id="adminEditPhase">${phases.map(phase => `<option value="${esc(phase)}">${esc(phase)}</option>`).join("")}</select></label>
            <label>Активный игрок<select id="adminEditActivePlayer">${players.map(player => `<option value="${esc(player.id)}">${esc(player.name)}</option>`).join("")}</select></label>
            <label>Номер хода<input id="adminEditTurn" type="number" min="1" step="1"></label>
        </div>
        <div id="adminEditQuestFields" class="adminEditFields" hidden>
            <label>Номер квеста игрока<select id="adminQuestSlot"></select></label>
            <label>Замена<select id="adminQuestReplacement"><option value="random">Случайный квест</option><option value="choose">Выбрать квест</option></select></label>
            <label id="adminQuestTypeField" hidden>Квест из колоды<select id="adminQuestType"><option value="">Загружаю список…</option></select></label>
            <p>Содержание квестов администраторам не показывается.</p>
        </div>
        <p id="adminEditStatus" role="status"></p>
        <div class="adminEditActions"><button type="button" class="gameModalButton" id="adminEditSave">Применить</button><button type="button" class="gameModalButton gameModalButtonSecondary" id="adminEditClose">Закрыть</button></div>`;
    overlay.append(modal);
    document.body.append(overlay);

    const byId = id => modal.querySelector(`#${id}`);
    const kind = byId("adminEditKind");
    const playerSelect = byId("adminEditPlayer");
    const territorySelect = byId("adminEditTerritory");
    const removedGeneralIndexes = new Set();
    const ownedTerritories = player => territories.filter(item => Number(item.owner) === Number(player?.id));
    const positionOptions = player => `<option value="">Выберите территорию или тюрьму</option><option value="prison">В тюрьме</option>${options(ownedTerritories(player))}`;
    const appendGeneralRow = (player, index, general, isNew = false, isJailed = false) => {
        const rows = byId("adminEditGenerals");
        const row = document.createElement("div");
        const label = document.createElement("label");
        label.textContent = `Генерал ${index + 1}`;
        const select = document.createElement("select");
        select.required = true;
        select.dataset.generalIndex = String(index);
        select.innerHTML = positionOptions(player);
        const fallbackTerritory = ownedTerritories(player)[0]?.id ?? "prison";
        select.value = String(isNew ? fallbackTerritory : isJailed ? "prison" : general.pos ?? "");
        select.dataset.initialState = isNew ? "" : select.value;
        select.dataset.isNew = String(isNew);
        label.append(select);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Удалить генерала";
        remove.addEventListener("click", () => {
            if (!isNew) removedGeneralIndexes.add(index);
            row.remove();
            if (!rows.querySelector("select[data-general-index]")) rows.textContent = "У игрока нет генералов в списке.";
        });
        row.append(label, remove);
        if (!rows.querySelector("select[data-general-index]")) rows.replaceChildren(row);
        else rows.append(row);
    };
    const showPlayer = () => {
        removedGeneralIndexes.clear();
        const player = players.find(item => Number(item.id) === Number(playerSelect.value));
        const prisoners = player?.prisoners ?? [];
        const jailedGeneralIds = new Set(prisoners.flatMap(batch => batch.generalIds ?? []).map(String));
        byId("adminEditMoney").value = player?.balance?.playerMoney ?? player?.money ?? 0;
        byId("adminEditGlory").value = Number(player?.gloryPoints) || 0;
        byId("adminEditBoss").innerHTML = positionOptions(player);
        byId("adminEditBoss").value = String(player?.boss?.inPrison || prisoners.some(batch => batch.boss) ? "prison" : player?.boss?.pos ?? "");
        byId("adminEditBoss").dataset.initialState = byId("adminEditBoss").value;
        byId("adminEditBossLife").value = player?.life == null || !Number.isFinite(Number(player.life)) ? 3 : Number(player.life);
        byId("adminEditPrisoners").value = prisoners.reduce((sum, item) => sum + (Number(item.bandits) || 0), 0);
        byId("adminEditEliminated").value = String(Boolean(player?.eliminated));
        const generalRows = byId("adminEditGenerals");
        generalRows.replaceChildren();
        for (const [index, general] of (player?.generals ?? []).entries()) {
            appendGeneralRow(player, index, general, false, Boolean(general.inPrison || jailedGeneralIds.has(String(general.id))));
        }
        if (!(player?.generals ?? []).length) generalRows.textContent = "У игрока нет генералов.";
    };
    const showTerritory = () => {
        const territory = territories.find(item => Number(item.id) === Number(territorySelect.value));
        byId("adminEditOwner").value = territory?.owner ?? 0;
        byId("adminEditBandits").value = Number(territory?.bandits) || 0;
        byId("adminEditActiveBandits").value = Number(territory?.activeBandits) || 0;
        byId("adminEditRegion").value = Number(territory?.region) || 1;
    };
    const showKind = () => {
        const selected = kind.value;
        byId("adminEditPlayerFields").hidden = selected !== "player";
        byId("adminEditTerritoryFields").hidden = selected !== "territory";
        byId("adminEditGameFields").hidden = selected !== "game";
        byId("adminEditQuestFields").hidden = selected !== "quest";
        modal.querySelector(".adminEditPlayerField").hidden = selected !== "player";
        modal.querySelector(".adminEditTerritoryField").hidden = selected !== "territory";
    };
    const fillQuestSlots = () => {
        const target = players.find(item => Number(item.id) === Number(playerSelect.value));
        const size = Number(activeGameState.gameSettings?.questHandSize) || 3;
        byId("adminQuestSlot").innerHTML = Array.from({ length: size }, (_, index) => `<option value="${index + 1}">Квест ${index + 1}</option>`).join("");
        byId("adminQuestSlot").disabled = !target || Boolean(target.eliminated);
    };
    byId("adminEditPolice").value = Number(activeGameState.gameState?.policeLevel) || 0;
    byId("adminQuestType").innerHTML = (activeGameState.adminQuestCatalog ?? []).map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("") || "<option value=\"\">Нет доступных квестов</option>";
    const activePhase = typeof activeGameState.gameState?.activePhase === "number"
        ? phases[activeGameState.gameState.activePhase] : activeGameState.gameState?.activePhase;
    byId("adminEditPhase").value = activePhase ?? phases[0] ?? "";
    const activeIndex = Number(activeGameState.gameState?.activePlayer);
    const activePlayerID = Number.isInteger(activeIndex) && activeIndex >= 1
        ? activeGameState.gameSettings?.playerOrder?.[activeIndex - 1] ?? activeIndex : activeIndex;
    byId("adminEditActivePlayer").value = activePlayerID ?? players[0]?.id ?? "";
    byId("adminEditTurn").value = Number(activeGameState.gameState?.turnNumber) || 1;
    showPlayer(); showTerritory(); showKind(); fillQuestSlots();
    playerSelect.addEventListener("change", () => { showPlayer(); fillQuestSlots(); });
    const onAdminQuestResult = event => {
        const result = event.detail;
        byId("adminEditStatus").textContent = result.text ?? (result.ok ? "Квест заменён." : "Не удалось заменить квест.");
    };
    window.addEventListener("admin-quest-result", onAdminQuestResult);
    byId("adminEditAddGeneral").addEventListener("click", () => {
        const player = players.find(item => Number(item.id) === Number(playerSelect.value));
        const rows = [...byId("adminEditGenerals").querySelectorAll("select[data-general-index]")];
        const nextIndex = Math.max((player?.generals ?? []).length - 1, ...rows.map(row => Number(row.dataset.generalIndex))) + 1;
        appendGeneralRow(player, nextIndex, {}, true);
    });
    territorySelect.addEventListener("change", showTerritory);
    kind.addEventListener("change", showKind);
    byId("adminQuestReplacement").addEventListener("change", event => {
        byId("adminQuestTypeField").hidden = event.currentTarget.value !== "choose";
    });
    byId("adminEditClose").addEventListener("click", () => { window.removeEventListener("admin-quest-result", onAdminQuestResult); overlay.remove(); });
    byId("adminEditSave").addEventListener("click", () => {
        const fields = {};
        let playerID = null, territoryID = null;
        if (kind.value === "quest") {
            const replacement = byId("adminQuestReplacement").value;
            const questId = replacement === "choose" ? byId("adminQuestType").value : null;
            if (replacement === "choose" && !questId) { byId("adminEditStatus").textContent = "Выберите квест из колоды."; return; }
            byId("adminEditStatus").textContent = "Отправляю замену…";
            if (!adminReplaceQuest(Number(playerSelect.value), Number(byId("adminQuestSlot").value), questId)) byId("adminEditStatus").textContent = "Нет соединения с сервером.";
            else byId("adminEditStatus").textContent = "Замена отправлена серверу.";
            return;
        } else if (kind.value === "player") {
            playerID = Number(playerSelect.value);
            const bossSelect = byId("adminEditBoss");
            const bossLife = byId("adminEditBossLife");
            if (!bossSelect.checkValidity()) { bossSelect.reportValidity(); return; }
            if (!bossLife.checkValidity()) { bossLife.reportValidity(); return; }
            fields.playerMoney = Number(byId("adminEditMoney").value);
            fields.gloryPoints = Number(byId("adminEditGlory").value);
            fields.bossLife = Number(bossLife.value);
            if (bossSelect.value !== bossSelect.dataset.initialState) fields.bossState = bossSelect.value;
            const generalSelects = [...byId("adminEditGenerals").querySelectorAll("select[data-general-index]")];
            for (const select of generalSelects) {
                if (!select.checkValidity()) { select.reportValidity(); return; }
            }
            const player = players.find(item => Number(item.id) === playerID);
            let nextGeneralIndex = (player?.generals ?? []).length;
            fields.generalStates = generalSelects
                .filter(select => select.dataset.isNew === "true" || select.value !== select.dataset.initialState).map(select => {
                const value = select.value;
                const isNew = select.dataset.isNew === "true";
                return { index: isNew ? nextGeneralIndex++ : Number(select.dataset.generalIndex), isNew, status: value === "prison" ? "prison" : "territory", territoryID: value };
            });
            for (const index of removedGeneralIndexes) fields.generalStates.push({ index, status: "remove" });
            const existing = (player?.prisoners ?? []).reduce((sum, item) => sum + (Number(item.bandits) || 0), 0);
            const wanted = Number(byId("adminEditPrisoners").value) || 0;
            fields.prisoners = structuredClone(player?.prisoners ?? []);
            if (wanted !== existing) {
                let remaining = wanted;
                for (const batch of fields.prisoners) {
                    const next = Math.min(remaining, Number(batch.bandits) || 0);
                    batch.bandits = next;
                    remaining -= next;
                }
                if (remaining > 0) {
                    const adminBatch = fields.prisoners.find(batch => String(batch.raidID) === `admin:${playerID}`);
                    if (adminBatch) adminBatch.bandits = (Number(adminBatch.bandits) || 0) + remaining;
                    else fields.prisoners.push({ raidID: `admin:${playerID}`, capturedTerritoryID: 0, bandits: remaining, generalIds: [], boss: false, adminManual: true });
                }
                fields.prisoners = fields.prisoners.filter(batch => Number(batch.bandits) > 0 || batch.boss || (batch.generalIds ?? []).length > 0);
            }
            fields.eliminated = byId("adminEditEliminated").value === "true";
        } else if (kind.value === "territory") {
            territoryID = Number(territorySelect.value);
            fields.owner = Number(byId("adminEditOwner").value);
            fields.bandits = Number(byId("adminEditBandits").value);
            fields.activeBandits = Number(byId("adminEditActiveBandits").value);
            fields.region = Number(byId("adminEditRegion").value);
        } else {
            fields.policeLevel = Number(byId("adminEditPolice").value);
            fields.activePhase = byId("adminEditPhase").value;
            fields.activePlayer = Number(byId("adminEditActivePlayer").value);
            fields.turnNumber = Number(byId("adminEditTurn").value);
        }
        byId("adminEditStatus").textContent = "Сохраняю…";
        if (!adminEditGame({ playerID, territoryID, fields })) byId("adminEditStatus").textContent = "Нет соединения с сервером.";
        else byId("adminEditStatus").textContent = "Изменения отправлены серверу.";
    });
}

document.addEventListener("open-admin-game-editor", showAdminGameEditor);

export function showPoliceTensionReport(tension) {
    if (!tension) return;
    if (document.getElementById("battleWindow")) {
        pendingPoliceTensionReport = { tension, raid: tension.raid ?? null };
        return;
    }
    const policeDice = Array.isArray(tension.dice) ? tension.dice : tension.die == null ? [] : [tension.die];
    const reportKey = String(tension.id ?? `${tension.levelBefore}:${tension.level}:${policeDice.join(",")}`);
    if (reportKey === lastPoliceTensionReportKey) return;
    lastPoliceTensionReportKey = reportKey;
    document.getElementById("policeTensionReportOverlay")?.remove();
    document.getElementById("policeTensionReportWindow")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "policeTensionReportOverlay";
    overlay.className = "modal-overlay policeTensionOverlay";
    const modal = document.createElement("section");
    modal.id = "policeTensionReportWindow";
    modal.className = "modalWindow policeTensionReportWindow";
    const raidThreshold = Number(tension.raidThreshold) || 5;
    const dice = renderBattleDice(policeDice);
    const level = Number(tension.level ?? tension.currentLevel ?? 0);
    const levelBefore = Math.max(0, Number(tension.levelBefore) || 0);
    const levelChange = Number(tension.levelChange) || 0;
    const remaining = Math.max(0, raidThreshold - level);
    const pluralPoints = remaining === 1 ? "пункт" : remaining > 1 && remaining < 5 ? "пункта" : "пунктов";
    const nextRaidText = tension.raidTriggered
        ? `Порог рейда: ${raidThreshold} · рейд начался`
        : `Порог рейда: ${raidThreshold} · осталось ${remaining} ${pluralPoints}`;
    const diceResultText = policeDice.length === 2
        ? `на двух кубиках выпало ${policeDice.join(" и ")}`
        : `на кубике выпало ${policeDice[0]}`;
    const levelChangeText = Math.abs(levelChange) === 1 ? "1 пункт" : `${Math.abs(levelChange)} пункта`;
    const reason = tension.attacked
        ? `${tension.policeAttacked ? "Было нападение на полицию." : "Была атака на игрока или свободную территорию."}\nПолиция: ${diceResultText}.\nУровень полиции повышается на ${levelChangeText}.`
        : Number(tension.die) === 1 && levelChange === -1
            ? `Атаки не было.\nПолиция: на кубике выпало ${tension.die}.\nУровень полиции уменьшается на 1 пункт.`
            : `Атаки не было.\nПолиция: на кубике выпало ${tension.die}.\nУровень полиции не уменьшается.`;
    const raid = tension.raid;
    const raidMessage = tension.raidTriggered
        ? raid?.territoryID !== undefined
            ? `Порог ${raidThreshold} достигнут. Полиция проводит рейд на территории ${raid.territoryID}.`
            : "Порог достигнут. Полиция проводит рейд, но территорию определить не удалось."
        : "";
    modal.innerHTML = `<h2>Фаза полиции</h2>
        <p class="policeTensionLevels">${tension.levelBefore ?? 0}<span>${levelChange > 0 ? "+" : "−"}${Math.abs(levelChange)} →</span>${tension.level}</p>
        <p class="policeNextRaid">${nextRaidText}</p>
        <p class="policeTensionReason">${reason}</p>
        ${dice ? `<div class="policeDiceResults">${dice}</div>` : ""}
        ${raidMessage ? `<p class="policeTensionRule">${raidMessage}</p>` : ""}
        <button type="button" id="policeTensionReportClose">Продолжить</button>`;
    const close = () => {
        overlay.remove();
        modal.remove();
    };
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#policeTensionReportClose").addEventListener("click", close);
    document.body.append(overlay, modal);
}

async function animatePoliceTensionDie(modal, result, index = 0) {
    const cube = modal.querySelector(`.policeDiceResults .battleDieSlot[data-die-index="${index}"] .battleDieCube`);
    if (!cube || !modal.isConnected) return;
    const bounds = cube.getBoundingClientRect();
    const clone = cube.cloneNode(true);
    const wrapper = document.createElement("div");
    Object.assign(wrapper.style, {
        position: "fixed", zIndex: "6002", left: `${bounds.left}px`, top: `${bounds.top}px`,
        width: `${bounds.width}px`, height: `${bounds.height}px`, perspective: "700px", pointerEvents: "none"
    });
    Object.assign(clone.style, {
        position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
        visibility: "visible"
    });
    clone.style.setProperty("--battle-die-size", `${bounds.width}px`);
    cube.style.visibility = "hidden";
    wrapper.append(clone);
    document.body.append(wrapper);

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const startX = viewportWidth / 2 - centerX;
    const startY = viewportHeight + bounds.height - centerY;
    const landingX = viewportWidth * (.1 + Math.random() * .8);
    const landingY = viewportHeight * (.1 + Math.random() * .8);
    const dx = landingX - centerX;
    const dy = landingY - centerY;
    const spinX = Math.random() * 360 - 180;
    const spinY = Math.random() * 360 - 180;
    const spinZ = Math.random() * 360 - 180;
    const face = diceFaceRotation(result);
    const start = `translate3d(${startX}px,${startY}px,0) rotateX(45deg) rotateY(45deg) rotateZ(45deg)`;
    const middle = `translate3d(${startX + dx / 2}px,${startY + dy / 2}px,0) rotateX(${spinX}deg) rotateY(${spinY}deg) rotateZ(${spinZ}deg)`;
    const landing = `translate3d(${dx}px,${dy}px,0)`;
    const finalRotation = `rotateX(${face.x}deg) rotateY(${face.y}deg) rotateZ(${face.z}deg)`;
    const pause = duration => new Promise(resolve => window.setTimeout(resolve, duration));

    try {
        await clone.animate([{ transform: start }, { transform: middle }], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
        if (!modal.isConnected) return;
        await clone.animate([{ transform: middle }, { transform: `${landing} ${finalRotation}` }], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
        await pause(1000);
        if (!modal.isConnected) return;
        await clone.animate([
            { transform: `${landing} ${finalRotation}`, offset: 0 },
            { transform: `translate3d(${dx / 2}px,${dy / 2}px,0) ${finalRotation}`, offset: .5 },
            { transform: finalRotation, offset: 1 }
        ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
    } finally {
        wrapper.remove();
        if (cube.isConnected) cube.style.visibility = "";
    }
}





export function showBalanceWindow(gotMoneyInfo) {
    const overlay = document.createElement("div");
    overlay.id = "balanceOverlay";
    overlay.className = "modal-overlay";

    const modal = document.createElement("div");
    modal.id = "balanceWindow";
    modal.className = "modalWindow balanceWindow";

    const balancePlayer = activeGameState?.playersState?.find(item => Number(item.id) === Number(gotMoneyInfo.playerID))
        ?? activeGameState?.playersState?.find(item => Number(item.id) === Number(activeGameState?.gameState?.activePlayer));
    const territoryIncome = gotMoneyInfo.playerTerritories * activeGameState.gameSettings.prices.territoriesPrice;
    const monopolyIncome = gotMoneyInfo.playerMonopoly * activeGameState.gameSettings.prices.monopolyPrice;
    const legalIncome = Number(gotMoneyInfo.legalIncome ?? 200);
    const banditCost = gotMoneyInfo.playerBandits * activeGameState.gameSettings.prices.banditsPrice;
    const generalCost = gotMoneyInfo.playerGenerals * activeGameState.gameSettings.prices.generalsPrice;
    const totalChange =
        territoryIncome + monopolyIncome + legalIncome + banditCost + generalCost;

    const formatMoney = amount =>
        `${amount > 0 ? "+" : ""}${amount.toLocaleString("ru-RU")} 000 $`;

    modal.innerHTML = `
        <div class="moveWindowTitle">Баланс игрока ${balancePlayer?.name ?? `Игрок ${gotMoneyInfo.playerID ?? activeGameState?.gameState?.activePlayer ?? ""}`}</div>
        <div class="balanceTurnPlayer">Сейчас ходит: ${balancePlayer?.name ?? `игрок ${gotMoneyInfo.playerID ?? activeGameState?.gameState?.activePlayer ?? ""}`}</div>

        <div class="balanceRows">
            <div class="balanceRow">
                <span>Доход за территории</span>
                <strong>${formatMoney(territoryIncome)}</strong>
            </div>
            <div class="balanceRow">
                <span>Доход за монополии</span>
                <strong>${formatMoney(monopolyIncome)}</strong>
            </div>
            <div class="balanceRow">
                <span>Легальный доход</span>
                <strong>${formatMoney(legalIncome)}</strong>
            </div>
            <div class="balanceRow">
                <span>Расходы на бандитов</span>
                <strong>${formatMoney(banditCost)}</strong>
            </div>
            <div class="balanceRow">
                <span>Расходы на генералов</span>
                <strong>${formatMoney(generalCost)}</strong>
            </div>

            <div class="balanceRow balanceTotal">
                <span>Изменение баланса</span>
                <strong>${formatMoney(totalChange)}</strong>
            </div>
            <div class="balanceRow balanceCurrent">
                <span>Баланс сейчас</span>
                <strong>${formatMoney(gotMoneyInfo.playerMoney)}</strong>
            </div>
        </div>

        <button type="button" id="balanceOkButton">Понятно</button>
    `;

    const closeWindow = () => {
        overlay.remove();
        modal.remove();
    };

    overlay.addEventListener("click", closeWindow);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#balanceOkButton").addEventListener("click", closeWindow);

    document.body.append(overlay, modal);
}


/*
============================================================
==========================  MOVE  ==========================
============================================================
*/

export function showMoveTerrTarget(gotMoveInfo){
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(gotMoveInfo.fromTerrID));
    const targets = (source?.neighbors ?? []).map(Number).filter(neighborID => {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === neighborID);
        return territory && Number(territory.owner) === Number(gotMoveInfo.terrOwner);
    });
    const owner = activeGameState?.playersState?.find(item => Number(item.id) === Number(gotMoveInfo.terrOwner));
    const color = hexToRgb(owner?.color ?? "#e7be54") ?? { r: 231, g: 190, b: 84 };
    targets.forEach(territoryID => colorPolygon(territoryID, color.r, color.g, color.b, 0.5));
    return targets;
};

export function showAbandonTerritoryWindow(gotMoveInfo, onConfirm, onNormalMove, onCancel) {
    document.getElementById("moveOverlay")?.remove();
    document.getElementById("moveWindow")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "moveOverlay";
    const modal = document.createElement("div");
    modal.id = "moveWindow";
    modal.className = "modalWindow attackWindow";
    const extraUnits = [gotMoveInfo.abandonBoss ? "Босс" : null, gotMoveInfo.abandonGeneral ? "генерал" : null].filter(Boolean);
    const extraUnitMessage = extraUnits.length ? ` Также уйдут: ${extraUnits.join(" и ")}.` : "";
    const normalMoveButton = gotMoveInfo.activeBoss || gotMoveInfo.activeGeneral
        ? `<button class="gameModalButton gameModalButtonSecondary" id="moveAbandonNormal" type="button">Обычное движение</button>` : "";
    modal.innerHTML = `
        <div class="moveWindowTitle">Покинуть территорию ${gotMoveInfo.fromTerrID}?</div>
        <div id="moveGarrisonHint">Последний бандит уйдёт, территория станет свободной. Выберите свою соседнюю территорию для отхода.${extraUnitMessage}</div>
        <div class="doubleAttackActions">
            <button class="gameModalButton" id="moveAbandonConfirm" type="button">Покинуть территорию</button>
            ${normalMoveButton}
            <button class="gameModalButton gameModalButtonSecondary" id="moveAbandonCancel" type="button">Отмена</button>
        </div>`;
    const close = () => { overlay.remove(); modal.remove(); };
    overlay.addEventListener("click", () => { close(); onCancel?.(); });
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#moveAbandonCancel").addEventListener("click", () => { close(); onCancel?.(); });
    modal.querySelector("#moveAbandonConfirm").addEventListener("click", () => { close(); onConfirm?.(); });
    modal.querySelector("#moveAbandonNormal")?.addEventListener("click", () => { close(); onNormalMove?.(); });
    document.body.append(overlay, modal);
}

export function showMoveWindow(gotMoveInfo) {
    const overlay = document.createElement("div");
    overlay.id = "moveOverlay";
    const modal = document.createElement("div");
    modal.id = "moveWindow";
    modal.className = "modalWindow attackWindow";

    modal.innerHTML = `
        <div class="moveWindowTitle">Перемещение: ${gotMoveInfo.fromTerrID} → ${gotMoveInfo.toTerrID}</div>
        <div class="moveOptions attackOptions">
            <label><input type="checkbox" id="moveBoss" ${!gotMoveInfo.activeBoss ? "disabled" : ""}> Босс</label>
            <label><input type="checkbox" id="moveGeneral" ${!gotMoveInfo.activeGeneral ? "disabled" : ""}> Генерал</label>
        </div>
        <label class="doubleAttackSliderLabel"><span>Бандиты: <strong><span id="moveBanditsValue">0</span> / ${gotMoveInfo.activeBandits}</strong></span><input type="range" id="moveBandits" min="0" max="${gotMoveInfo.activeBandits}" value="0"></label>
        <div id="moveGarrisonHint">На территории останется бандитов: ${gotMoveInfo.totalBandits}</div>
        <div class="doubleAttackActions"><button class="gameModalButton" id="moveButton" type="button">Передвинуть</button><button class="gameModalButton gameModalButtonSecondary" id="moveCancelButton" type="button">Отмена</button></div>
    `;
    modal.addEventListener("click", event => event.stopPropagation());
    const close = () => { overlay.remove(); modal.remove(); };
    overlay.addEventListener("click", close);

    document.body.append(overlay, modal);

    const banditsSlider = modal.querySelector("#moveBandits");
    const banditsValue = modal.querySelector("#moveBanditsValue");
    const boss = modal.querySelector("#moveBoss");
    const general = modal.querySelector("#moveGeneral");
    const updateSelection = () => {
        banditsValue.textContent = banditsSlider.value;
        modal.querySelector("#moveGarrisonHint").textContent = `На территории останется бандитов: ${gotMoveInfo.totalBandits - Number(banditsSlider.value)}`;
        modal.querySelector("#moveButton").disabled = Number(banditsSlider.value) + Number(boss.checked) + Number(general.checked) < 1;
    };

    banditsSlider.addEventListener("input", updateSelection);
    boss.addEventListener("change", updateSelection);
    general.addEventListener("change", updateSelection);
    modal.querySelector("#moveCancelButton").addEventListener("click", close);
    updateSelection();

    modal.querySelector("#moveButton").addEventListener("click", () => {
        let movement ={
            fromTerrID:gotMoveInfo.fromTerrID,
            toTerrID:gotMoveInfo.toTerrID,
            bandits:Number(banditsSlider.value),
            boss : boss.checked,
            general : general.checked,
        }

        reqMoveFromTo(movement);

        close();
    });
}


export function animation_moveBoss(input){

    let bossPosition = activeMapData.territories.find(ter => Number(ter.id) === Number(input.toTerrID))?.boss;
    const bossToken = document.getElementById(`p_${input.playerID}_boss`);
    if (!bossToken || !bossPosition) return;
    animateSvgToken(bossToken, bossPosition[0] * scale, bossPosition[1] * scale);

}

export function animation_moveGeneral(input) {
    const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(input.playerID));
    const generalID = Number.isInteger(Number(input.generalIndex))
        ? Number(input.generalIndex)
        : player?.generals?.findIndex(g => Number(g.pos) === Number(input.fromTerrID));
    const newGeneralPosition = activeMapData.territories.find(ter => Number(ter.id) === Number(input.toTerrID))?.generals;
    const generalToken = generalID >= 0 ? document.getElementById(`p_${player.id}_general_${generalID + 1}`) : null;

    if (generalID === -1 || !generalToken || !newGeneralPosition) return;

    animateSvgToken(generalToken, newGeneralPosition[0] * scale, newGeneralPosition[1] * scale);
}

function animateSvgToken(token, x, y, duration = 700) {
    const start = readSvgTranslation(token);
    if (!start) {
        token.setAttribute("transform", `translate(${x} ${y})`);
        return;
    }
    animateSvgTranslation(token, start, { x, y }, duration);
}

function animateSvgTranslation(element, start, end, duration) {
    const startedAt = performance.now();
    const frame = now => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = progress * progress * (3 - 2 * progress);
        const x = start.x + (end.x - start.x) * eased;
        const y = start.y + (end.y - start.y) * eased;
        element.setAttribute("transform", `translate(${x} ${y})`);
        if (progress < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}

export function animation_moveBandits(input) {
    const from = activeGameState?.territoriesState?.find(t => Number(t.id) === Number(input.fromTerrID));
    const to = activeGameState?.territoriesState?.find(t => Number(t.id) === Number(input.toTerrID));
    const player = activeGameState?.playersState?.find(p => Number(p.id) === Number(input.playerID));
    if (!from || !to || !player) return;

    //from.bandits -= input.bandits;
    //from.activeBandits -= input.bandits;

    const fromObject = document.getElementById(`t_${input.fromTerrID}_bandit`);
    const toObject = document.getElementById(`t_${input.toTerrID}_bandit`);
    const fromText = fromObject?.querySelector("text");

    if (fromText) fromText.textContent = from.bandits;
    if (!fromObject || !toObject) return;

    const svg = fromObject.ownerSVGElement;
    const start = readSvgTranslation(fromObject);
    const end = readSvgTranslation(toObject);
    if (!start || !end) return;

    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");

    const playerRGBcolor = hexToRgb(player.color) ?? { r: 120, g: 120, b: 120 };
    const brightness = (playerRGBcolor.r * 299 + playerRGBcolor.g * 587 + playerRGBcolor.b * 114) / 1000;
    const contrastColor = brightness < 128 ? "white" : "black";


    circle.setAttribute("cx", "0");
    circle.setAttribute("cy", "0");
    circle.setAttribute("r", "12");
    circle.setAttribute("fill", player.color);
    circle.setAttribute("stroke", "black");
    circle.setAttribute("stroke-width", "2");

    text.setAttribute("x", "0");
    text.setAttribute("y", "0");
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("dominant-baseline", "central");
    text.setAttribute("fill", contrastColor);
    text.setAttribute("font-size", "12");
    text.setAttribute("font-weight", "bold");
    text.textContent = input.bandits;

    group.append(circle, text);
    svg.appendChild(group);

    group.setAttribute("transform", `translate(${start.x} ${start.y})`);
    animateSvgTranslation(group, start, end, 1000);
    window.setTimeout(() => {
        group.remove();
        const toText = toObject.querySelector("text");
        if (toText) toText.textContent = to.bandits;
    }, 1000);
}

function readSvgTranslation(element) {
    const matrix = element.transform?.baseVal?.consolidate()?.matrix;
    if (matrix && Number.isFinite(matrix.e) && Number.isFinite(matrix.f)) return { x: matrix.e, y: matrix.f };
    const match = element.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/);
    return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
}







/*
============================================================
=========================  ATTACK  =========================
============================================================
*/


export function showAttackTerrTarget(gotAttackInfo){
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(gotAttackInfo.fromTerrID));
    if (!source) return false;
    const targets = (source.neighbors ?? [])
        .map(neighborID => ({ id: Number(neighborID), state: activeTerritoriesState?.find(item => Number(item.id) === Number(neighborID)) }))
        .filter(item => item.state && Number(item.state.owner) !== Number(gotAttackInfo.terrOwner));
    if (!targets.length) return false;

    targets.forEach(({ id: neighborID, state }) => {
        const enemyID = Number(state.owner);
        //console.log("Terr ",neighborID," Owner: ",enemyID);
        let enemyColor;
        if (enemyID>0){
            enemyColor = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === enemyID)?.color ?? "#e7be54") ?? { r: 231, g: 190, b: 84 };
        } else if(enemyID<0) {enemyColor= {r:0,g:0,b:0,a:0.8}
        } else {enemyColor= hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(gotAttackInfo.terrOwner))?.color ?? "#e7be54") ?? { r: 231, g: 190, b: 84 };}

        colorPolygon(neighborID,enemyColor.r,enemyColor.g,enemyColor.b,1);
    });
    return targets.map(item => item.id);

};



export function showAttackWindow(gotAttackInfo) {
    closeBattleWindow();
    document.getElementById("attackOverlay")?.remove();
    document.getElementById("attackWindow")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "attackOverlay";
    const modal = document.createElement("div");
    modal.id = "attackWindow";
    modal.className = "modalWindow attackWindow";
    const sourceUnits = gotAttackInfo.totalBandits + Number(gotAttackInfo.activeBoss)
        + Number(gotAttackInfo.sourceGeneralCount || 0);

    modal.innerHTML = `
        <div class="moveWindowTitle">Атака: ${gotAttackInfo.fromTerrID} → ${gotAttackInfo.toTerrID}</div>
        <div class="moveOptions attackOptions">
            <label><input type="checkbox" id="attackBoss" ${!gotAttackInfo.activeBoss ? "disabled" : ""}> Босс</label>
            <label><input type="checkbox" id="attackGeneral" ${!gotAttackInfo.activeGeneral ? "disabled" : ""}> Генерал</label>
        </div>
        <div class="moveBandits">Бандиты: <span id="attackBanditsValue">0</span> / <span id="attackBanditsMax">${Math.max(0, gotAttackInfo.totalBandits - 1)}</span> доступно для отправки
            <input type="range" id="attackBandits" min="0" max="${Math.max(0, gotAttackInfo.totalBandits - 1)}" value="0">
        </div>
        <label class="attackAbandonOption"><input type="checkbox" id="attackAbandonTerritory"> Отправить весь отряд и освободить территорию</label>
        <div id="attackGarrisonHint"></div>
        <button type="button" id="attackButton">Начать атаку</button>
        <button type="button" id="doubleAttackButton" class="gameModalButton gameModalButtonSecondary">Двойная атака</button>
    `;
    modal.addEventListener("click", event => event.stopPropagation());
    overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); clearAllTerrTarget(); });
    document.body.append(overlay, modal);

    const slider = modal.querySelector("#attackBandits");
    const boss = modal.querySelector("#attackBoss");
    const general = modal.querySelector("#attackGeneral");
    const abandonTerritory = modal.querySelector("#attackAbandonTerritory");
    const button = modal.querySelector("#attackButton");
    const doubleButton = modal.querySelector("#doubleAttackButton");
    const emptyTerritoryHint = gotAttackInfo.captureEmpty
        ? '<div id="attackEmptyTerritoryHint">Для захвата пустой территории нужно отправить минимум 3 бандитов.</div>' : "";
    if (emptyTerritoryHint) modal.querySelector("#attackGarrisonHint").insertAdjacentHTML("beforebegin", emptyTerritoryHint);
    let manualSelection = { bandits: Number(slider.value), boss: boss.checked, general: general.checked };
    const updateSelection = () => {
        const abandoning = abandonTerritory.checked;
        if (abandoning) {
            slider.max = String(gotAttackInfo.totalBandits);
            slider.value = String(gotAttackInfo.totalBandits);
            boss.checked = Boolean(gotAttackInfo.activeBoss);
            general.checked = Number(gotAttackInfo.sourceGeneralCount) > 0;
        } else {
            const selectedBoss = Number(boss.checked);
            const selectedGeneral = Number(general.checked);
            const maxBandits = Math.max(0, Math.min(gotAttackInfo.totalBandits - 1,
                sourceUnits - selectedBoss - selectedGeneral - 1));
            slider.max = String(maxBandits);
            if (Number(slider.value) > maxBandits) slider.value = String(maxBandits);
        }
        slider.disabled = abandoning;
        boss.disabled = abandoning || !gotAttackInfo.activeBoss;
        general.disabled = abandoning || !gotAttackInfo.activeGeneral;
        modal.querySelector("#attackBanditsValue").textContent = slider.value;
        modal.querySelector("#attackBanditsMax").textContent = slider.max;
        const selected = Number(slider.value) + Number(boss.checked)
            + (abandoning ? Number(gotAttackInfo.sourceGeneralCount) || 0 : Number(general.checked));
        button.disabled = abandoning
            ? selected !== sourceUnits
            : selected < 1 || selected >= sourceUnits;
        button.disabled ||= selected < 1
            || (gotAttackInfo.captureEmpty && Number(slider.value) < 3);
        doubleButton.disabled = abandoning || selected < 1 || selected >= sourceUnits;
        modal.querySelector("#attackGarrisonHint").textContent = abandoning
            ? "В бой уйдут все фигуры; территория освободится, если отряд не вернётся."
            : `На территории останется бандитов: ${gotAttackInfo.totalBandits - Number(slider.value)}`;
    };
    slider.addEventListener("input", updateSelection);
    boss.addEventListener("change", updateSelection);
    general.addEventListener("change", updateSelection);
    abandonTerritory.addEventListener("change", () => {
        if (abandonTerritory.checked) {
            manualSelection = { bandits: Number(slider.value), boss: boss.checked, general: general.checked };
        } else {
            slider.value = String(manualSelection.bandits);
            boss.checked = manualSelection.boss;
            general.checked = manualSelection.general;
        }
        updateSelection();
    });
    updateSelection();
    button.addEventListener("click", () => {
        reqAttackFromTo({
            fromTerrID: gotAttackInfo.fromTerrID,
            toTerrID: gotAttackInfo.toTerrID,
            bandits: Number(slider.value),
            boss: boss.checked,
            general: general.checked,
            generalIndex: gotAttackInfo.generalIndex,
            abandonTerritory: abandonTerritory.checked
        });
        overlay.remove();
        modal.remove();
    });
    doubleButton.addEventListener("click", () => {
        const organizer = { fromTerrID: gotAttackInfo.fromTerrID, toTerrID: gotAttackInfo.toTerrID,
            bandits: Number(slider.value), boss: boss.checked, general: general.checked, generalIndex: gotAttackInfo.generalIndex };
        overlay.remove(); modal.remove();
        beginDoubleAttackSelection(organizer);
    });
}

export function showDoubleAttackOfferComposer({ maxBandits = 0, hasBoss = false, generalIndexes = [], title = "Состав союзника",
    sourcePlayerID = null, sourceTerritoryID = null, ownLabel = "Ваш состав", initialForce = {}, otherForce = null, onSubmit, onCancel }) {
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    modal.innerHTML = `<div class="moveWindowTitle">${title}</div>
        <div class="doubleContributionList">
            ${otherForce ? doubleAttackForceRow(otherForce) : ""}
            <div id="doubleOwnForcePreview"></div>
        </div>
        <label class="doubleAttackSliderLabel"><span>Бандиты <strong><span id="doubleBanditValue">${Math.min(Number(initialForce.bandits) || 0, Math.max(0, maxBandits - 1))}</span> / ${Math.max(0, maxBandits - 1)}</strong></span><input id="doubleBandits" type="range" min="0" max="${Math.max(0, maxBandits - 1)}" value="${Math.min(Number(initialForce.bandits) || 0, Math.max(0, maxBandits - 1))}"></label>
        <div class="doubleAttackForceChecks"><label><input id="doubleBoss" type="checkbox" ${hasBoss ? "" : "disabled"} ${initialForce.boss && hasBoss ? "checked" : ""}> Босс</label>
        <label><input id="doubleGeneral" type="checkbox" ${generalIndexes.length ? "" : "disabled"} ${initialForce.general && generalIndexes.length ? "checked" : ""}> Генерал</label></div>
        <p id="doubleForceHint">Выберите хотя бы одну фигуру, оставив одну на исходной территории.</p>
        <div class="doubleAttackActions"><button class="gameModalButton" id="doubleSubmit" type="button">Отправить предложение</button><button class="gameModalButton gameModalButtonSecondary" id="doubleCancel" type="button">Отмена</button></div>`;
    modal.addEventListener("click", event => event.stopPropagation());
    overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    document.body.append(overlay, modal);
    const bandits = modal.querySelector("#doubleBandits"), boss = modal.querySelector("#doubleBoss"), general = modal.querySelector("#doubleGeneral");
    const update = () => {
        const maxAllowed = Math.max(0, maxBandits - 1);
        bandits.max = String(maxAllowed);
        if (Number(bandits.value) > maxAllowed) bandits.value = String(maxAllowed);
        modal.querySelector("#doubleBanditValue").textContent = bandits.value;
        const selected = Number(bandits.value) + Number(boss.checked) + Number(general.checked);
        modal.querySelector("#doubleSubmit").disabled = selected < 1;
        modal.querySelector("#doubleOwnForcePreview").innerHTML = doubleAttackForceRow({
            playerID: sourcePlayerID, territoryID: sourceTerritoryID, role: ownLabel,
            force: { bandits: Number(bandits.value), boss: boss.checked, general: general.checked }
        });
    };
    bandits.addEventListener("input", update); boss.addEventListener("change", update); general.addEventListener("change", update); update();
    modal.querySelector("#doubleCancel").addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    modal.querySelector("#doubleSubmit").addEventListener("click", () => {
        const preferredGeneralIndex = Number(initialForce.generalIndex);
        const generalIndex = general.checked
            ? (generalIndexes.includes(preferredGeneralIndex) ? preferredGeneralIndex : Number(generalIndexes[0]))
            : null;
        onSubmit?.({ bandits: Number(bandits.value), boss: boss.checked, general: general.checked, generalIndex });
        overlay.remove(); modal.remove();
    });
}

function escapeModalText(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function doubleAttackForceRow({ playerID, territoryID, force = {}, role = "Отряд" } = {}) {
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID));
    const color = /^#[\da-f]{6}$/i.test(player?.color ?? "") ? player.color : "#b99c66";
    const playerName = player?.name || (playerID == null ? "Игрок" : `Игрок ${playerID}`);
    const bandits = Math.max(0, Number(force.bandits) || 0);
    const generals = Number(Boolean(force.general));
    const bosses = Number(Boolean(force.boss));
    const unitBadges = battleForceBadges(bandits, generals, bosses, color);
    const summary = [bandits ? `${bandits} бандитов` : "", generals ? "генерал" : "", bosses ? "босс" : ""]
        .filter(Boolean).join(" · ") || "Состав не выбран";
    return `<div class="doubleContributionRow" style="--territory-owner-color:${color}">
        <div class="doubleContributionInfo"><span>${escapeModalText(role)}</span><strong>${escapeModalText(playerName)}</strong><small>С территории №${escapeModalText(territoryID ?? "—")}</small></div>
        <div class="doubleContributionTokens">${unitBadges}<small>${escapeModalText(summary)}</small></div>
    </div>`;
}

function doubleAttackTerritoryCard(id, title) {
    const state = activeTerritoriesState?.find(item => Number(item.id) === Number(id));
    const mapTerritory = activeMapData?.territories?.find(item => Number(item.id) === Number(id));
    const owner = activeGameState?.playersState?.find(item => Number(item.id) === Number(state?.owner));
    const district = mapTerritory?.region ?? Math.floor(Number(id) / 10);
    const color = /^#[\da-f]{6}$/i.test(owner?.color ?? "") ? owner.color : "#b99c66";
    const ownerName = Number(state?.owner) > 0 ? (owner?.name || `Игрок ${state.owner}`)
        : Number(state?.owner) === -1 ? "Полиция" : Number(state?.owner) === -2 ? "Департамент" : "Свободная территория";
    return `<div class="doubleRouteCard" style="--territory-owner-color:${color}">
        <span class="doubleRouteRole">${escapeModalText(title)}</span>
        <strong>Территория №${escapeModalText(id)}</strong>
        <small>Район ${escapeModalText(district)} · ${escapeModalText(ownerName)}</small>
    </div>`;
}

export function showDoubleAttackNegotiation(info, roomID, actorID) {
    const isCounter = Boolean(info.counter);
    const name = activeGameState?.playersState?.find(item => Number(item.id) === Number(info.organizerID))?.name || `Игрок ${info.organizerID}`;
    const helperTerritoryOwner = activeTerritoriesState?.find(item => Number(item.id) === Number(info.helperTerrID))?.owner;
    const helperName = activeGameState?.playersState?.find(item => Number(item.id) === Number(helperTerritoryOwner))?.name || `Игрок ${helperTerritoryOwner}`;
    const askComposer = () => {
        const actorIsOrganizer = Number(actorID) === Number(info.organizerID);
        const ownPlayerID = actorIsOrganizer ? Number(info.organizerID) : Number(helperTerritoryOwner);
        const ownTerritoryID = actorIsOrganizer ? Number(info.fromTerrID) : Number(info.helperTerrID);
        const ownPlayer = activeGameState?.playersState?.find(item => Number(item.id) === ownPlayerID);
        const ownTerritory = activeTerritoriesState?.find(item => Number(item.id) === ownTerritoryID);
        const generals = (ownPlayer?.generals ?? []).map((g, index) => Number(g.pos) === ownTerritoryID ? index : -1).filter(index => index >= 0);
        const hasBoss = Number(ownPlayer?.boss?.pos) === ownTerritoryID;
        const otherPlayerID = actorIsOrganizer ? Number(helperTerritoryOwner) : Number(info.organizerID);
        const otherTerritoryID = actorIsOrganizer ? Number(info.helperTerrID) : Number(info.fromTerrID);
        const otherPlayerForce = actorIsOrganizer ? info.offer : info.organizerRequest;
        const ownForce = actorIsOrganizer ? info.organizerRequest : info.offer;
        const otherForceLabel = actorIsOrganizer ? `${helperName} отправляет` : `${name} отправляет`;
        showDoubleAttackOfferComposer({ title: "Ваш состав для двойной атаки", maxBandits: Number(ownTerritory?.bandits) || 0, hasBoss, generalIndexes: generals,
            sourcePlayerID: ownPlayerID, sourceTerritoryID: ownTerritoryID, initialForce: ownForce,
            ownLabel: actorIsOrganizer ? "Ваш основной отряд" : "Ваш отряд союзника",
            otherForce: { playerID: otherPlayerID, territoryID: otherTerritoryID, force: otherPlayerForce, role: otherForceLabel },
            onSubmit: offer => respondDoubleAttack(roomID, info.negotiationID, "counter", offer, actorID),
            onCancel: () => showDoubleAttackNegotiation(info, roomID, actorID) });
    };
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    const organizerTerritory = info.fromTerrID ?? "?";
    const helperContributionRole = Number(info.offerFromID) === Number(actorID)
        ? "Ваш состав помощника"
        : `${Number(info.offerFromID) === Number(info.organizerID) ? name : helperName} предложил состав помощника`;
    const targetCard = doubleAttackTerritoryCard(info.targetID, "Общая цель");
    const contributions = `<div class="doubleContributionList">
        ${doubleAttackForceRow({ playerID: info.organizerID, territoryID: organizerTerritory,
            force: info.organizerRequest, role: Number(actorID) === Number(info.organizerID) ? "Ваш основной отряд" : `${name} отправляет` })}
        ${doubleAttackForceRow({ playerID: helperTerritoryOwner, territoryID: info.helperTerrID,
            force: info.offer, role: helperContributionRole })}
        </div><div class="doubleAttackTarget"><span>Цель атаки</span> <b>→</b> ${targetCard}</div>`;
    modal.innerHTML = `<div class="moveWindowTitle">${isCounter ? "Встречное предложение" : "Приглашение к двойной атаке"}</div>
        <p class="doubleAttackIntro"><strong>${isCounter ? "Обсуждение состава атаки" : `${escapeModalText(name)} приглашает вас`}</strong></p>
        ${contributions}
        <div class="doubleAttackActions"><button class="gameModalButton" id="doubleAccept" type="button">Согласиться</button><button class="gameModalButton gameModalButtonSecondary" id="doubleCounter" type="button">Предложить свой состав</button><button class="gameModalButton gameModalButtonSecondary" id="doubleDecline" type="button">${isCounter ? "Отменить переговоры" : "Отказаться"}</button></div>`;
    modal.addEventListener("click", event => event.stopPropagation());
    overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); });
    document.body.append(overlay, modal);
    modal.querySelector("#doubleAccept").addEventListener("click", () => { respondDoubleAttack(roomID, info.negotiationID, "accept", null, actorID); overlay.remove(); modal.remove(); });
    modal.querySelector("#doubleCounter").addEventListener("click", () => { overlay.remove(); modal.remove(); askComposer(); });
    modal.querySelector("#doubleDecline").addEventListener("click", () => {
        const action = isCounter && Number(actorID) === Number(info.organizerID) ? "cancel" : "decline";
        respondDoubleAttack(roomID, info.negotiationID, action, null, actorID); overlay.remove(); modal.remove();
    });
}

export function showDoubleAttackDeclined(info, actorID, onSolo, onCancel) {
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    modal.innerHTML = `<div class="moveWindowTitle">Союзник отказался</div><p>Бой не начался. Вы можете атаковать выбранным отрядом самостоятельно или отменить атаку.</p><div class="doubleAttackActions"><button class="gameModalButton" id="doubleSolo">Атаковать самому</button><button class="gameModalButton gameModalButtonSecondary" id="doubleCancel">Отменить атаку</button></div>`;
    modal.addEventListener("click", event => event.stopPropagation()); overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    document.body.append(overlay, modal);
    modal.querySelector("#doubleSolo").addEventListener("click", () => { overlay.remove(); modal.remove(); onSolo?.(info.organizerRequest, actorID); });
    modal.querySelector("#doubleCancel").addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
}

export function closeBattleWindow() {
    for (const timer of autoBattleRollTimers.values()) clearTimeout(timer);
    autoBattleRollTimers.clear();
    if (battleRoundPresentationTimer) clearTimeout(battleRoundPresentationTimer);
    if (battleRoundMarkTimer) clearTimeout(battleRoundMarkTimer);
    if (battleRoundResultTimer) clearTimeout(battleRoundResultTimer);
    if (battleBackshotPresentationTimer) clearTimeout(battleBackshotPresentationTimer);
    if (battleCompletionTimer) clearTimeout(battleCompletionTimer);
    battleRoundPresentationTimer = null;
    battleRoundMarkTimer = null;
    battleRoundResultTimer = null;
    battleBackshotPresentationTimer = null;
    battleCompletionTimer = null;
    battleRoundPresentationUntil = 0;
    battleBackshotPresentationUntil = 0;
    deferredBattleUpdate = null;
    document.getElementById("battleOverlay")?.remove();
    document.getElementById("battleWindow")?.remove();
}

function finishCompletedBattle(battleID) {
    const modal = document.getElementById("battleWindow");
    if (!modal || modal.dataset.battleId !== String(battleID)) return;
    if (modal.dataset.battleReturning === "true") return;
    const dice = [...modal.querySelectorAll(".battleDieCube")];
    if (dice.length) {
        modal.dataset.battleReturning = "true";
        const height = window.innerHeight;
        for (const cube of dice) {
            const sign = cube.closest(".battleSide-defender") ? -1 : 1;
            const current = cube.style.transform || "";
            cube.animate([
                { transform: current || "translate3d(0,0,0) rotateX(0deg) rotateY(0deg) rotateZ(0deg)", opacity: 1 },
                { transform: `translate3d(0, ${sign * (height * .62)}px, 0) rotateX(180deg) rotateY(-240deg) rotateZ(110deg)`, opacity: 0 }
            ], { duration: 900, easing: "cubic-bezier(.35,.05,.75,.35)", fill: "forwards" });
        }
        battleCompletionTimer = setTimeout(() => finalizeCompletedBattle(battleID), 930);
        return;
    }
    finalizeCompletedBattle(battleID);
}

function finalizeCompletedBattle(battleID) {
    const modal = document.getElementById("battleWindow");
    if (!modal || modal.dataset.battleId !== String(battleID)) return;
    closeBattleWindow();
    autoBattleRollByBattle.delete(String(battleID));
    if (pendingPoliceTensionReport) {
        const pending = pendingPoliceTensionReport;
        pendingPoliceTensionReport = null;
        showPoliceTensionReport({ ...pending.tension, raid: pending.raid });
    }
}

function renderBattleDice(rolls, opposingRolls = [], role = "attacker", animate = false) {
    const values = Array.isArray(rolls) ? rolls : [];
    return `<span class="battleDiceRow battleDiceRow-${role}${values.length ? "" : " battleDiceEmpty"}" aria-label="Кубики: ${values.length}">${values.map((value, index) => {
        const result = Math.max(1, Math.min(6, Number(value) || 1));
        const loses = Number(opposingRolls?.[index]) > Number(value);
        const markImage = loses && !animate ? "x_red.png" : "x_no.png";
        return `<span class="battleDieSlot${loses ? " battleDieLoses" : ""}${animate ? " battleDieRolling" : ""}" data-die-index="${index}" data-result="${result}" data-loses="${loses}">
            <span class="battleDieCube" aria-label="${result}"${animate ? "" : ` style="transform: rotateX(${diceFaceRotation(result).x}deg) rotateY(${diceFaceRotation(result).y}deg) rotateZ(${diceFaceRotation(result).z}deg)"`}>
                <img class="battleDieFace battleDieFace-1" src="img/Dice/dice_1.png" alt="">
                <img class="battleDieFace battleDieFace-2" src="img/Dice/dice_2.png" alt="">
                <img class="battleDieFace battleDieFace-3" src="img/Dice/dice_3.png" alt="">
                <img class="battleDieFace battleDieFace-4" src="img/Dice/dice_4.png" alt="">
                <img class="battleDieFace battleDieFace-5" src="img/Dice/dice_5.png" alt="">
                <img class="battleDieFace battleDieFace-6" src="img/Dice/dice_6.png" alt="">
            </span><img class="battleDieMark" src="img/Dice/${markImage}" alt="">
        </span>`;
    }).join("")}</span>`;
}

function backshotPresentationKey(battle) {
    const result = battle?.backshotResult;
    if (!Array.isArray(result?.dice) || !result.dice.length || result.skipped) return null;
    return `${battle.id}:${battle.rounds?.length ?? 0}:${result.shooterID}:${result.retreatingPlayerID}:${result.dice.join(",")}`;
}

function renderBackshotResult(battle, result, animate = false) {
    if (!result) return "";
    const retreatingName = battleParticipantName(result.retreatingPlayerID);
    const shooterID = result.shooterID ?? (result.retreatingSide === "attacker"
        ? battle.defender?.playerID ?? battle.targetOwnerBefore
        : battle.attackerID);
    const shooterName = battleSideName(shooterID, "Стрелявший игрок");
    if (result.skipped) {
        return `<section class="battleBackshotCard battleBackshotSkipped"><strong>Выстрел в спину</strong>
            <p>Первый участник двойной атаки, ${escapeModalText(retreatingName)}, отступил без ответного выстрела.</p></section>`;
    }
    const dice = Array.isArray(result.dice) ? result.dice : [];
    const diceMarkup = dice.map(value => {
        const face = Math.max(1, Math.min(6, Number(value) || 1));
        const hit = face >= 4;
        return `<span class="battleDieSlot battleBackshotDie${animate ? " battleDieRolling" : hit ? " battleBackshotHit" : " battleBackshotMiss"}" data-result="${face}" data-hit="${hit}">
            <span class="battleDieCube"${animate ? "" : ` style="transform: rotateX(${diceFaceRotation(face).x}deg) rotateY(${diceFaceRotation(face).y}deg) rotateZ(${diceFaceRotation(face).z}deg)"`}>
                <img class="battleDieFace battleDieFace-1" src="img/Dice/dice_1.png" alt=""><img class="battleDieFace battleDieFace-2" src="img/Dice/dice_2.png" alt=""><img class="battleDieFace battleDieFace-3" src="img/Dice/dice_3.png" alt=""><img class="battleDieFace battleDieFace-4" src="img/Dice/dice_4.png" alt=""><img class="battleDieFace battleDieFace-5" src="img/Dice/dice_5.png" alt=""><img class="battleDieFace battleDieFace-6" src="img/Dice/dice_6.png" alt="">
            </span><span class="battleBackshotMark" aria-hidden="true">${hit ? "✓" : "×"}</span></span>`;
    }).join("");
    const summary = !result.shoot ? "Решение: не стрелять в спину."
        : dice.length ? `Попаданий: ${Number(result.hits) || 0} из ${dice.length} · потери бандитов: ${Number(result.losses) || 0}`
            : "Выстрел не произведён · у стороны нет кубиков.";
    const action = !result.shoot ? "не стреляет в спину"
        : dice.length ? "стреляет в спину" : "не может выстрелить";
    return `<section class="battleBackshotCard${animate ? " battleBackshotAnimating" : ""}">
        <strong>${escapeModalText(shooterName)} ${action} · отступает ${escapeModalText(retreatingName)}</strong>
        ${diceMarkup ? `<div class="battleDiceRow battleBackshotDiceRow">${diceMarkup}</div>` : ""}
        <p class="battleBackshotSummary${animate ? " battleBackshotSummaryPending" : ""}">${summary}</p>
    </section>`;
}

function animateBackshotDice(modal, battle, result) {
    const dice = [...(modal.querySelectorAll(".battleBackshotDiceRow .battleDieSlot") ?? [])];
    if (!dice.length) return;
    modal.querySelector(".battleBackshotCard")?.classList.remove("battleBackshotAnimating");
    const shooterID = Number(result.shooterID ?? (result.retreatingSide === "attacker"
        ? battle.defender?.playerID ?? battle.targetOwnerBefore : battle.attackerID));
    const fromTop = shooterID !== Number(battle.attackerID);
    const animations = dice.map((slot, index) => {
        const cube = slot.querySelector(".battleDieCube");
        const rect = cube?.getBoundingClientRect();
        if (!cube || !rect) return Promise.resolve();
        const distance = fromTop ? -(rect.bottom + 12) : window.innerHeight - rect.top + 12;
        const face = diceFaceRotation(Number(slot.dataset.result));
        const end = `rotateX(${face.x}deg) rotateY(${face.y}deg) rotateZ(${face.z}deg)`;
        return cube.animate([
            { transform: `translate3d(0, ${distance}px, 0) rotateX(45deg) rotateY(45deg) rotateZ(45deg)` },
            { transform: `translate3d(0, ${distance / 2}px, 0) rotateX(${120 + index * 35}deg) rotateY(-165deg) rotateZ(215deg)`, offset: .45 },
            { transform: end }
        ], { duration: 650, delay: index * 55, easing: "cubic-bezier(.2,.72,.28,1)", fill: "forwards" }).finished.catch(() => undefined);
    });
    Promise.all(animations).then(() => new Promise(resolve => setTimeout(resolve, 600))).then(() => {
        if (!modal.isConnected) return;
        for (const slot of dice) {
            slot.classList.remove("battleDieRolling");
            slot.classList.add(slot.dataset.hit === "true" ? "battleBackshotHit" : "battleBackshotMiss");
        }
        modal.querySelector(".battleBackshotSummary")?.classList.remove("battleBackshotSummaryPending");
    });
}

function battleParticipantName(playerID) {
    return activeGameState?.playersState?.find(player => Number(player.id) === Number(playerID))?.name
        || (Number(playerID) > 0 ? `Игрок ${playerID}` : "Игрок");
}

function battleSideName(playerID, fallback) {
    const id = Number(playerID);
    if (id === -1) return "Полиция";
    if (id === -2) return "Полицейский департамент";
    return activeGameState?.playersState?.find(player => Number(player.id) === id)?.name
        || (id > 0 ? `Игрок ${id}` : fallback);
}

function battlePhaseStatus(battle, currentRound, ready, animateRound, mapChoice) {
    if (mapChoice) return "Выберите территорию для отступления";
    if (battle.status === "await_retreat_confirmation") return `${battleParticipantName(battle.pendingRetreatRequest?.playerID)} решает, отступать ли`;
    if (battle.status === "await_backshot_decision") {
        const shooterID = Number(battle.pendingBackshot?.shooterID);
        const defenderID = Number(battle.defender?.playerID ?? battle.targetOwnerBefore);
        if (battle.pendingBackshot?.retreatingSide === "attacker" && defenderID < 0) return "Полиция автоматически стреляет в спину";
        const shooterName = shooterID < 0 ? battleSideName(shooterID, "Полиция")
            : defenderID < 0 ? battleSideName(defenderID, "Полиция") : battleParticipantName(shooterID);
        return `${shooterName} решает, стрелять ли в спину`;
    }
    if (battle.status === "complete") {
        if (battle.winner === "draw") return "Бой завершён · ничья";
        return `Бой завершён · ${battle.winner === "attacker" ? "победил атакующий" : "победил защитник"}`;
    }
    if (battle.status === "await_boss_retreat") return "Босс ранен · выберите территорию для отступления";
    if (battle.status === "await_retreat_destination") return "Выберите территорию для отступления";
    if (animateRound) return "Идёт бой";
    if (battle.status === "await_rolls") {
        const attackerRollerID = Number(battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID);
        const defenderRollerID = Number(battle.defenderID ?? battle.defender?.playerID);
        const expected = [attackerRollerID, defenderRollerID]
            .filter((id, index, ids) => Number.isFinite(id) && id > 0 && ids.indexOf(id) === index);
        const waitingFor = expected.find(id => !ready.includes(id));
        if (expected.length === 1 && waitingFor) return `Ждём бросок · ${battleParticipantName(waitingFor)}`;
        if (ready.length === 0 && expected.length > 1) return "Ожидаем броски игроков";
        if (waitingFor) return `Ждём бросок · ${battleParticipantName(waitingFor)}`;
        if (expected.length > 1) return "Ожидаем броски игроков";
        if (Number(battle.defender?.playerID) < 0) return "Полиция бросает автоматически";
        return "Броски приняты";
    }
    if (["rolling", "resolving", "fighting", "resolving_retreat"].includes(battle.status)) return "Идёт бой";
    return "Бой продолжается";
}

function countSideUnits(side) {
    if (Array.isArray(side?.participants)) return side.participants.filter(participant => !participant.retreated)
        .reduce((sum, participant) => sum + (Number(participant.bandits) || 0) + (participant.generals?.length || 0) + Number(Boolean(participant.boss && !participant.bossWounded)), 0);
    return (Number(side?.bandits) || 0) + (side?.generals?.length || 0) + Number(Boolean(side?.boss && !side?.bossWounded));
}

function battleUnitBadge(type, value, color, lost = false, roller = false, playerID = "") {
    const count = Number(value) || 0;
    if (count <= 0) return "";
    const fill = lost ? "#999999" : color;
    const ownerAttribute = playerID === "" ? "" : ` data-player-id="${playerID}"`;
    if (type === "bandits") {
        const label = count > 99 ? "99+" : count;
        const hex = fill.match(/^#([\da-f]{6})$/i)?.[1];
        const rgb = hex ? [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)) : [120, 120, 120];
        const textFill = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 128 ? "white" : "black";
        return `<svg class="battleUnitBadge battleUnitBadge-bandits${lost ? " battleUnitBadge-lost" : ""}${roller ? " battleUnitBadge-roller" : ""}"${ownerAttribute} viewBox="0 0 36 36" role="img" aria-label="Бандиты: ${count}" style="--unit-color:${fill}"><circle cx="18" cy="18" r="15.5" fill="${fill}" stroke="black" stroke-width="2"/><text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="${textFill}" font-size="${label.length > 2 ? 9 : 12}" font-family="Arial, sans-serif" font-weight="700">${label}</text></svg>`;
    }
    const icons = Array.from({ length: count }, () => {
        const shape = type === "general"
            ? `<circle cx="18" cy="18" r="16" fill="#f2eddb" stroke="black" stroke-width="2"/><polygon points="18,4 30,11 30,25 18,32 6,25 6,11" fill="${fill}" stroke="black" stroke-width="1.5"/><text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="white" font-size="14" font-family="Arial, sans-serif">G</text>`
            : `<polygon points="18,1 33,9.5 33,26.5 18,35 3,26.5 3,9.5" fill="${fill}" stroke="black" stroke-width="2"/><circle cx="18" cy="18" r="10.5" fill="#f2eddb" stroke="black" stroke-width="1.5"/><text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="black" font-size="14" font-family="Arial, sans-serif">B</text>`;
        return `<svg class="battleUnitBadge battleUnitBadge-${type}${lost ? " battleUnitBadge-lost" : ""}${roller ? " battleUnitBadge-roller" : ""}"${ownerAttribute} viewBox="0 0 36 36" role="img" aria-label="${type === "general" ? "Генерал" : "Босс"}" style="--unit-color:${fill}">${shape}</svg>`;
    }).join("");
    return icons;
}

function battleForceBadges(bandits, generals, boss, color, lost = false, roller = false, playerID = "") {
    return `<div class="battleForceBadges">${battleUnitBadge("bandits", bandits, color, lost, roller, playerID)}${battleUnitBadge("general", generals, color, lost, roller, playerID)}${battleUnitBadge("boss", boss, color, lost, roller, playerID)}</div>`;
}

function battleRollerIDs(battle, currentRound, animateRound) {
    const attackerRollerID = Number(animateRound
        ? currentRound?.attackerRollerID ?? battle.nextAttackerRollerID ?? battle.attackerID
        : battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID);
    const defenderRollerID = Number(battle.defenderID ?? battle.defender?.playerID);
    if (animateRound) return new Set([attackerRollerID, defenderRollerID].filter(id => id > 0));
    if (battle.status !== "await_rolls") return new Set();
    const expected = [...new Set([attackerRollerID, defenderRollerID].filter(id => id > 0))];
    const ready = new Set((battle.rollReadyPlayers ?? []).map(Number));
    return new Set(expected.filter(id => !ready.has(id)));
}

function battleSideStats(item, battle, currentRound, animateRound = false) {
    const isDoubleAttack = item.role === "attacker" && battle.isDoubleAttack;
    const rollerIDs = battleRollerIDs(battle, currentRound, animateRound);
    const participants = isDoubleAttack ? (item.side?.participants ?? []) : [];
    const liveParticipants = participants.filter(participant => !participant.retreated);
    const sideColor = activeGameState?.playersState?.find(player => Number(player.id) === Number(item.id))?.color || "#b89b65";
    const rounds = battle.rounds ?? (currentRound ? [currentRound] : []);
    const lossesForRound = round => item.role === "defender" ? round.defenderLosses : round.attackerLosses;
    const computedLossTotals = rounds.reduce((sum, round) => {
        const loss = lossesForRound(round);
        sum.bandits += Number(loss?.bandits) || 0;
        sum.generals += loss?.generals?.length || 0;
        sum.boss ||= Boolean(loss?.boss);
        return sum;
    }, { bandits: 0, generals: 0, boss: false });
    const computedLossesByPlayer = new Map();
    for (const round of rounds) {
        for (const loss of lossesForRound(round)?.byPlayer ?? []) {
            const playerID = Number(loss.playerID);
            const aggregate = computedLossesByPlayer.get(playerID) ?? { playerID, bandits: 0, generals: 0, boss: false };
            aggregate.bandits += Number(loss.bandits) || 0;
            aggregate.generals += loss.generals?.length || 0;
            aggregate.boss ||= Boolean(loss.boss);
            computedLossesByPlayer.set(playerID, aggregate);
        }
    }
    const lossTotals = battle.totalLosses?.[item.role] ?? {
        ...computedLossTotals,
        byPlayer: [...computedLossesByPlayer.values()]
    };

    let activeMarkup;
    let lossesMarkup;
    if (isDoubleAttack) {
        const participantColor = participant => activeGameState?.playersState?.find(player => Number(player.id) === Number(participant.playerID))?.color || sideColor;
        const bandits = liveParticipants.map(participant => battleUnitBadge("bandits", (Number(participant.bandits) || 0) + (animateRound ? Number((currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID))?.bandits) || 0 : 0), participantColor(participant), false, rollerIDs.has(Number(participant.playerID)), participant.playerID)).join("");
        const generals = liveParticipants.map(participant => battleUnitBadge("general", (participant.generals?.length || 0) + (animateRound ? (currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID))?.generals?.length || 0 : 0), participantColor(participant), false, rollerIDs.has(Number(participant.playerID)), participant.playerID)).join("");
        const bosses = liveParticipants.map(participant => {
            const currentLoss = (currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID));
            const count = animateRound && currentLoss?.boss ? 1 : Number(Boolean(participant.boss || participant.bossWounded));
            return battleUnitBadge("boss", count, participantColor(participant), Boolean(participant.bossWounded && !animateRound), rollerIDs.has(Number(participant.playerID)), participant.playerID);
        }).join("");
        activeMarkup = `<div class="battleForceBadges">${bandits}${generals}${bosses}</div>`;

        const lossesByPlayer = new Map(participants.map(participant => [Number(participant.playerID), { bandits: 0, generals: 0, boss: false }]));
        for (const loss of lossTotals.byPlayer ?? []) {
            const aggregate = lossesByPlayer.get(Number(loss.playerID));
            if (!aggregate) continue;
            aggregate.bandits = Number(loss.bandits) || 0;
            aggregate.generals = Number(loss.generals) || 0;
            aggregate.boss = Boolean(loss.boss);
        }
        lossesMarkup = `<div class="battleLossPair">${participants.slice(0, 2).map(participant => {
            const loss = lossesByPlayer.get(Number(participant.playerID));
            const name = battleParticipantName(participant.playerID);
            const currentLoss = (currentRound?.attackerLosses?.byPlayer ?? []).find(entry => Number(entry.playerID) === Number(participant.playerID));
            const shownLoss = animateRound ? {
                bandits: Math.max(0, loss.bandits - (Number(currentLoss?.bandits) || 0)),
                generals: Math.max(0, loss.generals - (currentLoss?.generals?.length || 0)),
                boss: loss.boss && !currentLoss?.boss
            } : loss;
            return `<div class="battleLossPlayer" data-player-id="${participant.playerID}"><span>${name}</span>${battleForceBadges(shownLoss.bandits, shownLoss.generals, 0, "#999999", true, false, participant.playerID)}</div>`;
        }).join("")}</div>`;
    } else {
        const side = item.side ?? {};
        const roundLoss = item.role === "defender" ? currentRound?.defenderLosses : currentRound?.attackerLosses;
        activeMarkup = battleForceBadges(
            (Number(side.bandits) || 0) + (animateRound ? Number(roundLoss?.bandits) || 0 : 0),
            (side.generals?.length || 0) + (animateRound ? roundLoss?.generals?.length || 0 : 0),
            animateRound && roundLoss?.boss ? 1 : Number(Boolean(side.boss || side.bossWounded)),
            sideColor,
            Boolean(side.bossWounded && !animateRound),
            rollerIDs.has(Number(item.id)),
            item.id
        );
        lossesMarkup = battleForceBadges(
            Math.max(0, lossTotals.bandits - (animateRound ? Number(roundLoss?.bandits) || 0 : 0)),
            Math.max(0, lossTotals.generals - (animateRound ? roundLoss?.generals?.length || 0 : 0)),
            0,
            "#999999",
            true
        );
    }

    return `<div class="battleStats" data-total-units="${countSideUnits(item.side)}"><div class="battleStatsActive"><div class="battleStatCaption">Активны</div>${activeMarkup}</div><div class="battleStatsRule"></div><div class="battleStatsLost"><div class="battleStatCaption">Потери</div>${lossesMarkup}</div></div>`;
}


function displayBattleDiceCount(side) {
    const bandits = Number(side?.bandits) || 0;
    const base = bandits <= 0 ? 0 : bandits <= 5 ? 1 : bandits <= 10 ? 2 : bandits <= 20 ? 3 : 4;
    return Math.min(5, base + (side?.generals?.length || 0) + Number(side?.bossCount ?? Boolean(side?.boss)));
}

function currentBattleLossEvents(battle, currentRound) {
    const events = [];
    const defenderLoss = currentRound?.defenderLosses;
    if (defenderLoss) events.push({ role: "defender", playerID: battle.defenderID, loss: defenderLoss });
    const attackerLoss = currentRound?.attackerLosses;
    if (battle.isDoubleAttack) {
        for (const loss of attackerLoss?.byPlayer ?? []) events.push({ role: "attacker", playerID: loss.playerID, loss });
    } else if (attackerLoss) {
        events.push({ role: "attacker", playerID: battle.attackerID, loss: attackerLoss });
    }
    return events;
}

function animateBattleTokenTransfer(source, target, label, delay = 0) {
    if (!source || !target) return Promise.resolve();
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const token = source.cloneNode(true);
    const text = token.querySelector("text");
    if (text && label !== undefined) text.textContent = String(label);
    token.classList.remove("battleUnitBadge-roller");
    Object.assign(token.style, {
        position: "fixed", zIndex: "12000", left: `${sourceRect.left}px`, top: `${sourceRect.top}px`,
        width: `${sourceRect.width}px`, height: `${sourceRect.height}px`, margin: "0", pointerEvents: "none"
    });
    document.body.append(token);
    const dx = targetRect.left + targetRect.width / 2 - (sourceRect.left + sourceRect.width / 2);
    const dy = targetRect.top + targetRect.height / 2 - (sourceRect.top + sourceRect.height / 2);
    const animation = token.animate([
        { transform: "translate3d(0,0,0)", filter: "grayscale(0)" },
        { transform: `translate3d(${dx}px,${dy}px,0)`, filter: "grayscale(1)" }
    ], { duration: 720, delay, easing: "cubic-bezier(.2,.72,.28,1)", fill: "forwards" });
    return animation.finished.catch(() => undefined).finally(() => token.remove());
}

async function animateBattleLosses(modal, battle, currentRound, localPlayerIDs) {
    const events = currentBattleLossEvents(battle, currentRound);
    const transfers = [];
    const bossDamage = [];
    for (const event of events) {
        const { role, playerID, loss } = event;
        if (role === "attacker" && battle.isDoubleAttack && loss.boss) bossDamage.push(Number(playerID));
        else if (role === "defender" && loss.boss) bossDamage.push(Number(battle.defenderID));
        const side = modal.querySelector(`.battleSide-${role}`);
        if (!side) continue;
        const isDoubleParticipant = role === "attacker" && battle.isDoubleAttack;
        const ownerSelector = isDoubleParticipant ? `[data-player-id="${Number(playerID)}"]` : "";
        const lossGroup = isDoubleParticipant
            ? side.querySelector(`.battleStatsLost .battleLossPlayer${ownerSelector} .battleForceBadges`)
            : side.querySelector(".battleStatsLost > .battleForceBadges");
        if (!lossGroup) continue;

        const banditCount = Number(loss.bandits) || 0;
        if (banditCount > 0) {
            const source = side.querySelector(`.battleStatsActive .battleUnitBadge-bandits${ownerSelector}`);
            const transfer = animateBattleTokenTransfer(source, lossGroup, banditCount);
            if (source && transfer) transfers.push(transfer);
        }
        const generalCount = loss.generals?.length || 0;
        if (generalCount > 0) {
            const sources = [...side.querySelectorAll(`.battleStatsActive .battleUnitBadge-general${ownerSelector}`)].slice(0, generalCount);
            sources.forEach((source, index) => transfers.push(animateBattleTokenTransfer(source, lossGroup, undefined, index * 100)));
        }
    }
    await Promise.all(transfers);
    renderFinalBattleStats(modal, battle, currentRound);
    const eligibleBossDamage = [...new Set(bossDamage)].filter(playerID => localPlayerIDs.has(playerID));
    if (eligibleBossDamage.length) showBattleBossDamageNotice(eligibleBossDamage, battle);
}

function renderFinalBattleStats(modal, battle, currentRound) {
    for (const role of ["defender", "attacker"]) {
        const sideNode = modal.querySelector(`.battleSide-${role}`);
        if (!sideNode) continue;
        const isAttacker = role === "attacker";
        const id = Number(isAttacker ? battle.attackerID : battle.defenderID);
        const side = isAttacker ? battle.attacker : battle.defender;
        const stats = sideNode.querySelector(".battleStats");
        if (stats) stats.outerHTML = battleSideStats({ role, id, side }, battle, currentRound, false);
    }
}

function showBattleBossDamageNotice(playerIDs, battle) {
    const playerNames = playerIDs.map(playerID => battleParticipantName(playerID));
    const lifes = playerIDs.map(playerID => {
        const side = Number(battle.defenderID) === playerID
            ? battle.defender
            : battle.attacker?.participants?.find(participant => Number(participant.playerID) === playerID) ?? battle.attacker;
        return Number(side?.bossLife) || 0;
    });
    document.getElementById("battleBossDamageNotice")?.remove();
    const notice = document.createElement("div");
    notice.id = "battleBossDamageNotice";
    notice.setAttribute("role", "status");
    notice.textContent = playerIDs.map((playerID, index) => `${playerNames[index]}: ваш босс получил урон · осталось жизней: ${lifes[index]}`).join("\n");
    Object.assign(notice.style, {
        position: "fixed", zIndex: "12001", left: "50%", top: "42%", transform: "translate(-50%, -50%)",
        maxWidth: "min(90vw, 460px)", padding: "14px 18px", color: "#e6dfc2", textAlign: "center",
        whiteSpace: "pre-line", background: "rgba(29,29,27,.97)", border: "1px solid #c5b986",
        boxShadow: "0 0 0 3px #1d1d1b, 0 0 0 4px #c5b986, 0 8px 26px rgba(0,0,0,.7)",
        font: "600 15px 'Courier New', monospace", pointerEvents: "none"
    });
    document.body.append(notice);
    window.setTimeout(() => notice.remove(), 3500);
}

function animateBattleDice(modal, battle, currentRound, localPlayerIDs) {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const dice = [];
    for (const role of ["defender", "attacker"]) {
        const row = modal.querySelector(`.battleSide-${role} .battleDiceRow`);
        if (!row) continue;
        const landedPoints = [];
        for (const [index, slot] of [...row.querySelectorAll(".battleDieSlot")].entries()) {
            const cube = slot.querySelector(".battleDieCube");
            if (!cube) continue;
            const bounds = slot.getBoundingClientRect();
            const centerX = bounds.left + bounds.width / 2;
            const centerY = bounds.top + bounds.height / 2;
            const arenaTop = role === "defender" ? viewportHeight * .1 : viewportHeight * .6;
            const arenaBottom = role === "defender" ? viewportHeight * .4 : viewportHeight * .9;
            let landing = { x: viewportWidth / 2, y: (arenaTop + arenaBottom) / 2 };
            for (let attempt = 0; attempt < 50; attempt += 1) {
                landing = { x: viewportWidth * (.1 + Math.random() * .8), y: arenaTop + Math.random() * (arenaBottom - arenaTop) };
                if (landedPoints.every(point => Math.abs(landing.x - point.x) + Math.abs(landing.y - point.y) > bounds.width * 2)) break;
            }
            landedPoints.push(landing);
            const landingX = landing.x;
            const landingY = landing.y;
            const dx = landingX - centerX;
            const dy = landingY - centerY;
            const startX = viewportWidth * 0.5 - centerX;
            const startPointY = role === "defender" ? -bounds.height : viewportHeight + bounds.height;
            const startY = startPointY - centerY;
            const spinX = Math.random() * 360 - 180;
            const spinY = Math.random() * 360 - 180;
            const spinZ = Math.random() * 360 - 180;
            const end = diceFaceRotation(Number(slot.dataset.result));
            const landingTransform = `translate3d(${dx}px, ${dy}px, 0)`;
            const finalRotation = `rotateX(${end.x}deg) rotateY(${end.y}deg) rotateZ(${end.z}deg)`;
            const startTransform = `translate3d(${startX}px, ${startY}px, 0) rotateX(45deg) rotateY(45deg) rotateZ(45deg)`;
            const middleTransform = `translate3d(${startX + dx / 2}px, ${startY + dy / 2}px, 0) rotateX(${spinX}deg) rotateY(${spinY}deg) rotateZ(${spinZ}deg)`;
            cube.style.transform = startTransform;
            dice.push({ cube, landingTransform, finalRotation, startTransform, middleTransform, dx, dy });
        }
    }
    modal.classList.add("battleAnimating");
    const scatterAnimations = dice.map(item => item.cube.animate([
        { transform: item.startTransform },
        { transform: item.middleTransform }
    ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined));
    modal.classList.remove("battleWindowRollingIn");
    Promise.all(scatterAnimations)
        .then(() => Promise.all(dice.map(item => item.cube.animate([
            { transform: item.middleTransform },
            { transform: `${item.landingTransform} ${item.finalRotation}` }
        ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined))))
        .then(() => new Promise(resolve => window.setTimeout(resolve, 1000)))
        .then(() => {
            if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return [];
            return dice.map(item => item.cube.animate([
                { transform: `${item.landingTransform} ${item.finalRotation}`, offset: 0 },
                { transform: `translate3d(${item.dx * .5}px, ${item.dy * .5}px, 0) ${item.finalRotation}`, offset: .5 },
                { transform: `translate3d(0, 0, 0) ${item.finalRotation}`, offset: 1 }
            ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined));
        })
        .then(gatherAnimations => Promise.all(gatherAnimations)).then(async () => {
        if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return;
        await new Promise(resolve => window.setTimeout(resolve, 200));
        if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return;
        modal.querySelectorAll(".battleDieSlot").forEach(slot => {
            slot.classList.remove("battleDieRolling");
            if (slot.dataset.loses === "true") slot.querySelector(".battleDieMark").src = "img/Dice/x_red.png";
        });
        modal.classList.remove("battleAnimating");
        await new Promise(resolve => window.setTimeout(resolve, 450));
        if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return;
        await animateBattleLosses(modal, battle, currentRound, localPlayerIDs);
    });
}

function animateBattleDiceOut(modal) {
    if (!modal) return Promise.resolve();
    const animations = [];
    for (const role of ["attacker", "defender"]) {
        const row = modal.querySelector(`.battleSide-${role} .battleDiceRow`);
        for (const slot of row?.querySelectorAll(".battleDieSlot") ?? []) {
            const bounds = slot.getBoundingClientRect();
            const centerX = bounds.left + bounds.width / 2;
            const centerY = bounds.top + bounds.height / 2;
            const targetX = window.innerWidth / 2;
            const targetY = role === "defender" ? -bounds.height : window.innerHeight + bounds.height;
            const dx = targetX - centerX;
            const dy = targetY - centerY;
            const move = slot.animate([
                { transform: "translate3d(0,0,0)" },
                { transform: `translate3d(${dx}px,${dy}px,0)` }
            ], { duration: 320, easing: "ease-in", fill: "forwards" });
            animations.push(move.finished.catch(() => undefined));
        }
    }
    return Promise.all(animations);
}

function rollBattleAfterDiceReturn(modal, battle, playerID) {
    const submitted = new Set((modal?.dataset.battleRollRequests ?? "").split(",").filter(Boolean));
    if (submitted.has(String(playerID))) return;
    submitted.add(String(playerID));
    if (modal) {
        modal.dataset.battleRollRequests = [...submitted].join(",");
        const button = modal.querySelector(`.battleRollButton[data-player-id="${playerID}"]`);
        if (button) button.disabled = true;
    }
    const exitAnimation = modal?._battleDiceOutPromise ?? (modal ? (modal._battleDiceOutPromise = animateBattleDiceOut(modal)) : Promise.resolve());
    exitAnimation.finally(() => requestBattleRoll(battle, playerID));
}

function diceFaceRotation(value) {
    return ({ 1: { x: 0, y: 0, z: 0 }, 2: { x: 0, y: -90, z: 0 }, 3: { x: -90, y: 0, z: 0 },
        4: { x: 90, y: 0, z: 0 }, 5: { x: 0, y: 90, z: 0 }, 6: { x: 180, y: 0, z: 0 } })[value] ?? { x: 0, y: 0, z: 0 };
}

function getAutoBattleRoll(battleID, playerID) {
    return autoBattleRollByBattle.get(String(battleID))?.has(Number(playerID)) ?? false;
}

function setAutoBattleRoll(battleID, playerID, enabled) {
    const key = String(battleID);
    const choices = autoBattleRollByBattle.get(key) ?? new Set();
    if (enabled) choices.add(Number(playerID));
    else choices.delete(Number(playerID));
    if (choices.size) autoBattleRollByBattle.set(key, choices);
    else autoBattleRollByBattle.delete(key);
}

export function showBattleWindow(battle, myPlayerId) {
    if (!battle) return closeBattleWindow();
    const battleDefenderID = Number(battle.defender?.playerID ?? battle.targetOwnerBefore);
    if (battle.status === "await_backshot_decision" && battle.pendingBackshot?.retreatingSide === "attacker"
        && battleDefenderID < 0 && Number(myPlayerId) > 0) {
        const recoveryKey = `${battle.id}:${battle.pendingBackshot.retreatingPlayerID}:${battle.rounds?.length ?? 0}`;
        if (!policeBackshotRecoveryRequests.has(recoveryKey)) {
            if (respondBattleBackshot(battle, true, myPlayerId)) policeBackshotRecoveryRequests.add(recoveryKey);
        }
    }
    const readySignature = `${(battle.rollReadyPlayers ?? []).map(Number).sort((a, b) => a - b).join(",")}|${battle.nextAttackerRollerID ?? ""}|${battle.defenderID ?? battle.defender?.playerID ?? ""}`;
    if (battle.status === "complete" && Array.isArray(battle.gloryAwards)) {
        for (const [index, award] of battle.gloryAwards.entries()) {
            const awardKey = `${battle.id}:${index}:${award.playerID}:${award.amount}`;
            if (shownBattleGloryAwards.has(awardKey)) continue;
            shownBattleGloryAwards.add(awardKey);
            const recipient = activeGameState?.playersState?.find(player => Number(player.id) === Number(award.playerID));
            showGloryAwardNotice(award, recipient?.name);
        }
    }
    if (battle.status === "complete") showDoubleAttackGloryChoice(battle, myPlayerId);
    const nextRoundStarted = battle.status === "await_rolls" && (battle.rollReadyPlayers ?? []).length > 0;
    const currentRound = nextRoundStarted ? null : battle.currentRound;
    const roundKey = currentRound ? `${battle.id}:${currentRound.roundNumber}` : null;
    const backshotKey = backshotPresentationKey(battle);
    const existingWindow = document.getElementById("battleWindow");
    if (roundKey && roundKey === lastAnimatedBattleRoundKey
        && Date.now() < battleRoundPresentationUntil
        && existingWindow) {
        deferredBattleUpdate = { battle, myPlayerId };
        existingWindow.dataset.battleStatus = battle.status;
        return;
    }
    if (backshotKey && backshotKey === lastAnimatedBackshotKey
        && Date.now() < battleBackshotPresentationUntil
        && existingWindow) {
        deferredBattleUpdate = { battle, myPlayerId };
        existingWindow.dataset.battleStatus = battle.status;
        return;
    }
    const normalizedRoundKey = roundKey ?? "";
    const roundPresentationUnlock = Boolean(existingWindow?.dataset.battlePresentation === "true"
        && Date.now() >= battleRoundPresentationUntil);
    const backshotPresentationUnlock = Boolean(existingWindow?.dataset.battleBackshotPresentation === "true"
        && Date.now() >= battleBackshotPresentationUntil);
    const presentationUnlock = roundPresentationUnlock || backshotPresentationUnlock;
    if (existingWindow && existingWindow.dataset.battleId === String(battle.id)
        && existingWindow.dataset.battleRound === normalizedRoundKey
        && existingWindow.dataset.battleBackshot === (backshotKey ?? "")
        && existingWindow.dataset.battleStatus === battle.status
        && existingWindow.dataset.battleReady === readySignature
        && !presentationUnlock) {
        return;
    }
    closeBattleWindow();
    document.getElementById("attackOverlay")?.remove();
    document.getElementById("attackWindow")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "battleOverlay";
    const modal = document.createElement("div");
    modal.id = "battleWindow";
    modal.className = "modalWindow battleWindow";
    modal.dataset.battleId = String(battle.id);
    modal.dataset.battleStatus = battle.status;
    modal.dataset.battleRound = normalizedRoundKey;
    modal.dataset.battleBackshot = backshotKey ?? "";
    modal.dataset.battleReady = readySignature;
    const localPlayerIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (myPlayerId !== null && myPlayerId !== undefined) localPlayerIDs.add(Number(myPlayerId));
    const ready = (battle.rollReadyPlayers || []).map(Number);
    const animateRound = Boolean(roundKey && roundKey !== lastAnimatedBattleRoundKey);
    const pendingBackshotPresentation = Boolean(backshotKey && backshotKey !== lastAnimatedBackshotKey);
    const animateBackshot = pendingBackshotPresentation && !animateRound;
    const animateBackshotWhenReady = pendingBackshotPresentation;
    if (animateRound) modal.classList.add("battleWindowRollingIn");
    modal.dataset.battlePresentation = String(animateRound);
    modal.dataset.battleBackshotPresentation = String(animateBackshot);
    if (animateRound) {
        lastAnimatedBattleRoundKey = roundKey;
        battleRoundPresentationUntil = Date.now() + 3800;
    }
    if (animateBackshot) {
        lastAnimatedBackshotKey = backshotKey;
        battleBackshotPresentationUntil = Date.now() + 2600;
    }
    const mapChoice = beginBattleMapChoice(battle, myPlayerId);
    let retreatPrompt = "";
    if (battle.status === "await_retreat_confirmation" && localPlayerIDs.has(Number(battle.pendingRetreatRequest?.playerID))) {
        retreatPrompt = `<section class="battleDecisionPrompt" role="dialog" aria-modal="true" aria-labelledby="battleDecisionTitle">
            <strong class="battleDecisionPlayer">${escapeModalText(battleParticipantName(battle.pendingRetreatRequest.playerID))}</strong>
            <span class="battleDecisionQuestion" id="battleDecisionTitle">Вы точно хотите отступить?</span>
            <div class="battleDecisionButtons"><button type="button" class="battlePromptButton" data-prompt-kind="retreat" data-player-id="${battle.pendingRetreatRequest.playerID}" data-answer="yes">Да</button><button type="button" class="battlePromptButton" data-prompt-kind="retreat" data-player-id="${battle.pendingRetreatRequest.playerID}" data-answer="no">Нет</button></div>
        </section>`;
    } else if (battle.status === "await_backshot_decision" && localPlayerIDs.has(Number(battle.pendingBackshot?.shooterID))) {
        retreatPrompt = `<section class="battleDecisionPrompt" role="dialog" aria-modal="true" aria-labelledby="battleDecisionTitle">
            <strong class="battleDecisionPlayer">${escapeModalText(battleParticipantName(battle.pendingBackshot?.retreatingPlayerID))}</strong>
            <span class="battleDecisionQuestion" id="battleDecisionTitle">Отступает. Выстрелить в спину?</span>
            <div class="battleDecisionButtons"><button type="button" class="battlePromptButton" data-prompt-kind="backshot" data-player-id="${battle.pendingBackshot.shooterID}" data-answer="yes">Да</button><button type="button" class="battlePromptButton" data-prompt-kind="backshot" data-player-id="${battle.pendingBackshot.shooterID}" data-answer="no">Нет</button></div>
        </section>`;
    }
    const sideData = [
        { role: "defender", title: "Защитник", id: Number(battle.defenderID ?? battle.defender?.playerID), side: battle.defender,
            rolls: currentRound?.defenderRolls,
            losses: currentRound?.defenderLosses,
            opposingRolls: currentRound?.attackerRolls, opposingLosses: currentRound?.attackerLosses },
        { role: "attacker", title: "Атакующий", id: Number(battle.attackerID), side: battle.attacker,
            rollerID: Number(battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID),
            rolls: currentRound?.attackerRolls,
            losses: currentRound?.attackerLosses,
            opposingRolls: currentRound?.defenderRolls, opposingLosses: currentRound?.defenderLosses }
    ];
    const localChoices = [];
    const sideMarkup = sideData.map(item => {
        const player = activeGameState?.playersState?.find(entry => Number(entry.id) === item.id);
        const actionID = item.rollerID ?? item.id;
        const local = item.role === "attacker"
            ? (battle.isDoubleAttack
                ? (item.side.participants ?? []).some(participant => localPlayerIDs.has(Number(participant.playerID)))
                : localPlayerIDs.has(item.id))
            : localPlayerIDs.has(item.id);
        const canRoll = localPlayerIDs.has(actionID);
        const hasRolled = ready.includes(actionID);
        const auto = getAutoBattleRoll(battle.id, actionID);
        const sidePlayers = item.role === "attacker" && battle.isDoubleAttack
            ? (item.side.participants ?? []).map(participant => activeGameState?.playersState?.find(entry => Number(entry.id) === Number(participant.playerID))?.name || `Игрок ${participant.playerID}`).join(" + ")
            : player?.name || `Игрок ${item.id || "—"}`;
        const territoryColor = player?.color || "#b89b65";
        let actions = "<p class=\"battleWaiting\">Ожидается решение этого игрока.</p>";
        if (battle.status === "await_rolls" && local) {
            const retreatButtons = battle.isDoubleAttack
                ? (item.side.participants ?? []).filter(participant => localPlayerIDs.has(Number(participant.playerID)) && !participant.retreated).map(participant => `<button type="button" class="battleRetreatButton" data-player-id="${participant.playerID}">${escapeModalText(battleParticipantName(participant.playerID))}: отступить</button>`).join("")
                : item.role === "defender" && battle.defenderCanRetreat === false ? ""
                    : `<button type="button" class="battleRetreatButton" data-player-id="${item.id}">Отступить</button>`;
            actions = !canRoll
                ? `<p class="battleWaiting">Ждём бросок союзника: ${escapeModalText(battleParticipantName(actionID))}</p>${retreatButtons}`
                : animateRound
                ? `<span class="battleWaiting battleRoundWaiting">Показываем бросок</span>
                   <button type="button" class="battleRollButton" data-player-id="${actionID}" disabled>Бросить кубики</button>
                   <label class="battleAutoRoll"><input type="checkbox" class="battleAutoRollInput" data-player-id="${actionID}" ${auto ? "checked" : ""}> Автоматически</label>
                   ${retreatButtons}`
                : `<span class="battleWaiting">${hasRolled ? "Ждём ответный бросок" : ""}</span>
                <button type="button" class="battleRollButton" data-player-id="${actionID}" ${hasRolled ? "disabled" : ""}>Бросить кубики</button>
                <label class="battleAutoRoll"><input type="checkbox" class="battleAutoRollInput" data-player-id="${actionID}" ${auto ? "checked" : ""}> Автоматически</label>
                ${retreatButtons}`;
            if (canRoll && !animateRound && auto && !hasRolled) localChoices.push({ type: "auto", playerID: actionID });
        }
        if (battle.status === "await_retreat_destination" && item.role === "defender" && local) {
            actions = "<p class=\"battleWaiting\">Кликните по подсвеченной территории на карте для отступления.</p>";
        }
        if (battle.status === "await_boss_retreat") {
            const pending = battle.pendingBossRetreat?.find(entry => Number(entry.playerID) === item.id);
            if (pending && local) {
                actions = "<p class=\"battleWaiting\">Босс ранен · выберите подсвеченную территорию на карте.</p>";
                localChoices.push({ type: "boss", playerID: item.id });
            }
        }
        if (battle.status === "complete") {
            const winner = battle.winner === item.role;
            actions = `<p class="battleWinner">${winner ? "Эта сторона победила" : "Бой завершён"}</p>`;
        }
        const stats = battleSideStats(item, battle, currentRound, animateRound);
        const rollButton = actions.match(/<button type="button" class="battleRollButton"[\s\S]*?<\/button>/)?.[0] ?? "";
        const autoToggle = actions.match(/<label class="battleAutoRoll">[\s\S]*?<\/label>/)?.[0] ?? "";
        const retreatButtons = actions.match(/<button type="button" class="battleRetreatButton"[\s\S]*?<\/button>/g)?.join("") ?? "";
        const waiting = "";
        const dice = renderBattleDice(item.rolls, item.opposingRolls, item.role, animateRound);
        return `<section class="battleSide battleSide-${item.role}" style="--battle-side-color:${territoryColor}">
            <header class="battleSideHeader"><span class="battleSideTitle">${item.title}</span><span class="battlePlayerName">${sidePlayers}</span></header>
            ${item.role === "defender" ? `<div class="battleSideRetreat">${retreatButtons}</div>${stats}<div class="battleControls">${autoToggle}${rollButton}${waiting}</div><div class="battleDiceDock">${dice}</div>`
                : `<div class="battleDiceDock">${dice}</div><div class="battleControls">${rollButton}${autoToggle}${waiting}</div>${stats}<div class="battleSideRetreat">${retreatButtons}</div>`}
        </section>`;
    }).join("");
    const defenderID = battle.defender?.playerID ?? battle.defenderID;
    const attackerID = battle.attacker?.playerID ?? battle.attackerID;
    const defenderName = battleSideName(defenderID, "Защитник");
    const attackerName = battleSideName(attackerID, "Атакующий");
    const attackerDiceCount = animateRound && currentRound?.attackerRolls?.length ? currentRound.attackerRolls.length : displayBattleDiceCount(battle.attacker);
    const defenderDiceCount = animateRound && currentRound?.defenderRolls?.length ? currentRound.defenderRolls.length : displayBattleDiceCount(battle.defender);
    const phaseStatus = battlePhaseStatus(battle, currentRound, ready, animateRound, mapChoice);
    const sideHat = `<span class="battleCenterEmblem" aria-hidden="true"><i class="battleHatCrown"></i><b class="battleHatBrim"></b></span>`;
    modal.innerHTML = `<header class="battleWindowHeading">Бой за территорию ${battle.toTerrID}<small>${battle.fromTerrID} → ${battle.toTerrID}</small></header>
        <div class="battleDuelField">${sideMarkup}<div class="battleCenterDivider">${sideHat}<span class="battlePhaseStatus" role="status">${phaseStatus}</span>${sideHat}</div></div>
        <div class="battleMapPrompt${retreatPrompt ? " battleDecisionActive" : ""}" id="battleMapPrompt">${mapChoice ? "Выбор места отступления · отметьте территорию на карте" : ""}${retreatPrompt}${renderBackshotResult(battle, battle.backshotResult, animateBackshotWhenReady)}</div>`;
    modal.querySelectorAll(".battleRollButton").forEach(button => {
        const role = button.closest(".battleSide")?.classList.contains("battleSide-defender") ? "defender" : "attacker";
        button.textContent = `Бросить кубики (${role === "defender" ? defenderDiceCount : attackerDiceCount})`;
    });
    modal.querySelectorAll(".battleSide-defender .battlePlayerName").forEach(node => { node.textContent = defenderName; });
    modal.querySelectorAll(".battleSide-attacker .battlePlayerName").forEach(node => { node.textContent = battle.isDoubleAttack
        ? (battle.attacker?.participants ?? []).map(participant => battleParticipantName(participant.playerID)).join(" + ") : attackerName; });
    modal.addEventListener("click", event => event.stopPropagation());
    document.body.append(overlay, modal);
    if (animateRound) animateBattleDice(modal, battle, currentRound, localPlayerIDs);
    if (animateBackshot) animateBackshotDice(modal, battle, battle.backshotResult);
    if (mapChoice) {
        overlay.style.display = "none";
        modal.classList.add("battleMapSelection");
    }
    modal.querySelectorAll(".battleRollButton").forEach(button => button.addEventListener("click", event => {
        const playerID = Number(event.currentTarget.dataset.playerId);
        const timer = autoBattleRollTimers.get(playerID);
        if (timer) { clearTimeout(timer); autoBattleRollTimers.delete(playerID); }
        rollBattleAfterDiceReturn(modal, battle, playerID);
    }));
    modal.querySelectorAll(".battleAutoRollInput").forEach(input => input.addEventListener("change", event => {
        const playerID = Number(event.target.dataset.playerId);
        const enabled = event.target.checked;
        setAutoBattleRoll(battle.id, playerID, enabled);
        const timer = autoBattleRollTimers.get(playerID);
        if (!enabled && timer) { clearTimeout(timer); autoBattleRollTimers.delete(playerID); }
        if (enabled && !ready.includes(playerID) && !animateRound) {
            rollBattleAfterDiceReturn(modal, battle, playerID);
        }
    }));
    modal.querySelectorAll(".battleRetreatButton").forEach(button => button.addEventListener("click", () =>
        requestBattleRetreat(battle, Number(button.dataset.playerId))));
    modal.querySelectorAll(".battlePromptButton").forEach(button => button.addEventListener("click", () => {
        const accept = button.dataset.answer === "yes";
        const playerID = Number(button.dataset.playerId);
        if (button.dataset.promptKind === "retreat") respondBattleRetreat(battle, accept, playerID);
        else respondBattleBackshot(battle, accept, playerID);
    }));
    for (const item of localChoices.filter(choice => choice.type === "auto")) {
        if (autoBattleRollTimers.has(item.playerID)) continue;
        const timer = setTimeout(() => {
            autoBattleRollTimers.delete(item.playerID);
            if (getAutoBattleRoll(battle.id, item.playerID) && !ready.includes(item.playerID)) {
                rollBattleAfterDiceReturn(modal, battle, item.playerID);
            }
        }, 650);
        autoBattleRollTimers.set(item.playerID, timer);
    }
    if (battle.status === "complete" && !animateRound && !animateBackshot) {
        battleCompletionTimer = setTimeout(() => finishCompletedBattle(battle.id), 1000);
    }
    if (animateRound) {
        battleRoundResultTimer = setTimeout(() => {
            battleRoundResultTimer = null;
            for (const item of sideData) {
                const count = Number(item.side?.bandits) || 0;
                document.querySelectorAll(`#battleWindow .battleBanditForce[data-side="${item.role}"]`).forEach(node => { node.textContent = String(count); });
            }
        }, 2000);
        battleRoundPresentationTimer = setTimeout(() => {
            battleRoundPresentationTimer = null;
            const latest = deferredBattleUpdate ?? { battle, myPlayerId };
            deferredBattleUpdate = null;
            showBattleWindow(latest.battle, latest.myPlayerId);
        }, Math.max(0, battleRoundPresentationUntil - Date.now()));
    }
    if (animateBackshot) {
        battleBackshotPresentationTimer = setTimeout(() => {
            battleBackshotPresentationTimer = null;
            const latest = deferredBattleUpdate ?? { battle, myPlayerId };
            deferredBattleUpdate = null;
            showBattleWindow(latest.battle, latest.myPlayerId);
        }, Math.max(0, battleBackshotPresentationUntil - Date.now()));
    }
}

export function showDoubleAttackGloryChoice(battle, myPlayerId = JSON.parse(localStorage.getItem("activePlayer") || "null")) {
    if (!battle?.glorySharePending || Number(battle.glorySharePending.organizerID) !== Number(myPlayerId)
        || shownDoubleAttackGloryChoices.has(String(battle.id))) return;
    shownDoubleAttackGloryChoices.add(String(battle.id));
    document.getElementById("doubleAttackGloryOverlay")?.remove();
    document.getElementById("doubleAttackGloryWindow")?.remove();
    const pending = battle.glorySharePending;
    const overlay = document.createElement("div");
    overlay.id = "doubleAttackGloryOverlay";
    overlay.className = "doubleAttackGloryOverlay";
    const modal = document.createElement("section");
    modal.id = "doubleAttackGloryWindow";
    modal.className = "doubleAttackGloryWindow";
    const title = document.createElement("h2");
    title.textContent = "Слава за захват";
    const description = document.createElement("p");
    description.textContent = `Вы получили ${Number(pending.amount) || 0} очка славы за захват полиции. Хотите передать союзнику одно очко?`;
    const actions = document.createElement("div");
    actions.className = "doubleAttackGloryActions";
    const keep = document.createElement("button");
    keep.type = "button";
    keep.className = "gameModalButton gameModalButtonSecondary";
    keep.textContent = "Оставить всё себе";
    const share = document.createElement("button");
    share.type = "button";
    share.className = "gameModalButton";
    share.textContent = "Поделиться";
    const finish = value => {
        chooseDoubleAttackGlory(battle.id, value);
        overlay.remove(); modal.remove();
    };
    keep.addEventListener("click", () => finish(false));
    share.addEventListener("click", () => finish(true));
    actions.append(keep, share);
    modal.append(title, description, actions);
    overlay.addEventListener("click", () => finish(false));
    modal.addEventListener("click", event => event.stopPropagation());
    document.body.append(overlay, modal);
}

function showGloryNotice(message, secondLine = null) {
    let stack = document.getElementById("gloryNoticeStack");
    if (!stack) {
        stack = document.createElement("div");
        stack.id = "gloryNoticeStack";
        stack.className = "gloryNoticeStack";
        document.body.append(stack);
    }
    const notice = document.createElement("div");
    notice.className = "gloryNotice";
    const firstLine = document.createElement("div");
    firstLine.textContent = message;
    notice.append(firstLine);
    if (secondLine) {
        const detailLine = document.createElement("div");
        detailLine.className = "gloryNoticeDetail";
        detailLine.textContent = secondLine;
        notice.append(detailLine);
    }
    stack.append(notice);
    window.setTimeout(() => {
        notice.remove();
        if (!stack.childElementCount) stack.remove();
    }, 6500);
}

export function showDoubleAttackGloryResult({ share, organizerID, helperID }) {
    const organizer = activeGameState?.playersState?.find(player => Number(player.id) === Number(organizerID));
    const helper = activeGameState?.playersState?.find(player => Number(player.id) === Number(helperID));
    const organizerName = organizer?.name ?? `Игрок ${organizerID}`;
    const helperName = helper?.name ?? `Игрок ${helperID}`;
    showGloryNotice(share
        ? `${organizerName} поделился очком славы с ${helperName}.`
        : `${organizerName} решил оставить всю славу себе.`);
}

export function showGloryAwardNotice(award, recipientName = null, questText = null) {
    const amount = Math.max(0, Number(award?.amount) || 0);
    const lastTwo = amount % 100;
    const last = amount % 10;
    const points = lastTwo >= 11 && lastTwo <= 14 ? "очков"
        : last === 1 ? "очко" : last >= 2 && last <= 4 ? "очка" : "очков";
    const recipient = recipientName ?? `Игрок ${award?.playerID ?? "?"}`;
    const reason = String(award?.reason ?? "");
    const isQuest = reason.startsWith("quest:");
    const description = isQuest ? "за выполнение квеста"
        : reason === "policeDepartmentCaptured" ? "за захват полицейского департамента"
        : reason === "policeStationCaptured" ? "за захват полицейского участка"
        : reason === "bossKilled" ? "за победу над боссом"
        : reason === "bossDamaged" ? "за ранение босса"
        : reason === "defendedInMinority" ? "за защиту меньшими силами"
        : "за бой";
    const questDescription = questText || (isQuest ? reason.slice("quest:".length) : null);
    showGloryNotice(`${recipient} получил ${amount} ${points} славы ${description}.`, isQuest ? `Квест: ${questDescription}` : null);
}

export function showPrisonNotice(events = []) {
    const stackID = "prisonNoticeStack";
    let stack = document.getElementById(stackID);
    if (!stack) {
        stack = document.createElement("div");
        stack.id = stackID;
        Object.assign(stack.style, {
            position: "fixed", top: "16px", right: "16px", zIndex: "12000",
            display: "flex", flexDirection: "column", gap: "8px", maxWidth: "min(420px, calc(100vw - 32px))"
        });
        document.body.append(stack);
    }
    const plural = (count, forms) => {
        const n = Math.abs(Number(count)) % 100;
        const last = n % 10;
        if (n > 10 && n < 20) return forms[2];
        if (last > 1 && last < 5) return forms[1];
        if (last === 1) return forms[0];
        return forms[2];
    };
    for (const event of events ?? []) {
        const parts = [];
        const bandits = Math.max(0, Number(event.bandits) || 0);
        const generals = Math.max(0, Number(event.generals) || 0);
        if (event.boss) parts.push("босс");
        if (generals) parts.push(`${generals} ${plural(generals, ["генерал", "генерала", "генералов"])}`);
        if (bandits) parts.push(`${bandits} ${plural(bandits, ["бандит", "бандита", "бандитов"])}`);
        if (!parts.length) continue;
        const name = event.playerName || `Игрок ${event.playerID ?? ""}`.trim();
        const text = event.action === "jailed"
            ? `${name}: в тюрьму отправлены ${parts.join(", ")}.`
            : `${name}: из тюрьмы вышли ${parts.join(", ")}.`;
        const notice = document.createElement("div");
        notice.className = "prisonNotice";
        notice.textContent = text;
        Object.assign(notice.style, {
            padding: "12px 16px", borderRadius: "10px", color: "#f6ead0",
            background: "rgba(24, 21, 18, .96)", border: "1px solid #a68b5b",
            boxShadow: "0 6px 24px rgba(0,0,0,.4)", fontSize: "14px", lineHeight: "1.4"
        });
        stack.append(notice);
        window.setTimeout(() => {
            notice.remove();
            if (!stack.childElementCount) stack.remove();
        }, 7000);
    }
}





/*
============================================================
==========================  HIRE  ==========================
============================================================
*/


export function showHireWindow(hireInfo) {
    // Не допускаем открытия нескольких окон одновременно
    document.getElementById("hireOverlay")?.remove();
    document.getElementById("hireWindow")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "hireOverlay";

    const modal = document.createElement("div");
    modal.id = "hireWindow";

    const generalOption = hireInfo.hireGeneral
        ? `
            <label class="hireGeneralOption">
                <input type="checkbox" id="hireGeneral">
                Нанять генерала
            </label>
          `
        : "";

    modal.innerHTML = `
        <div class="moveWindowTitle">Наём на территории ${hireInfo.terrID}</div>

        ${generalOption}

        <div class="balanceRows">
            <div class="balanceRow">
                <label for="hireBandits">Нанять бандитов</label>
                <strong><span id="hireBanditsValue">0</span> / ${hireInfo.hireBandits}</strong>
            </div>
            <input
                type="range"
                id="hireBandits"
                min="0"
                max="${hireInfo.hireBandits}"
                value="0"
            >
        </div>

        <div class="hireSummary" aria-live="polite">
            <div class="hireSummaryRow"><span>Денег сейчас</span><strong id="hireCurrentMoney"></strong></div>
            <div class="hireSummaryRow"><span>Стоимость найма</span><strong id="hireCost"></strong></div>
            <div class="hireSummaryRow"><span>Изменение в следующем ходу</span><strong id="hireNextChange"></strong></div>
            <div class="hireSummaryRow hireSummaryTotal"><span>Баланс после следующего хода</span><strong id="hireAfterNext"></strong></div>
        </div>

        <button type="button" id="hireConfirmButton">Нанять</button>
    `;

    const closeWindow = () => {
        overlay.remove();
        modal.remove();
    };

    overlay.addEventListener("click", closeWindow);
    modal.addEventListener("click", event => event.stopPropagation());

    document.body.append(overlay, modal);

    const banditsSlider = modal.querySelector("#hireBandits");
    const generalCheckbox = modal.querySelector("#hireGeneral");
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(hireInfo.playerID));
    const balance = player?.balance ?? {};
    const prices = activeGameState?.gameSettings?.prices ?? {};
    const moneyNow = Number(balance.playerMoney ?? player?.money) || 0;
    const banditPrice = Math.abs(Number(prices.banditsPrice) || 0);
    const generalPrice = Math.abs(Number(prices.generalsPrice) || 0);
    const hireButton = modal.querySelector("#hireConfirmButton");
    const formatMoney = (amount, signed = false) => `${signed && amount > 0 ? "+" : ""}${Math.round(amount).toLocaleString("ru-RU")} 000 $`;
    const updateHirePreview = () => {
        if (generalCheckbox) {
            generalCheckbox.disabled = moneyNow < generalPrice * 2;
            if (generalCheckbox.disabled) generalCheckbox.checked = false;
        }
        const general = Boolean(generalCheckbox?.checked);
        const affordableBandits = banditPrice > 0
            ? Math.floor(Math.max(0, moneyNow - Number(general) * generalPrice * 2) / (banditPrice * 2))
            : Number(hireInfo.hireBandits) || 0;
        const banditLimit = Math.min(Number(hireInfo.hireBandits) || 0, affordableBandits);
        banditsSlider.max = String(banditLimit);
        if (Number(banditsSlider.value) > banditLimit) banditsSlider.value = String(banditLimit);
        modal.querySelector("#hireBanditsValue").textContent = banditsSlider.value;
        const bandits = Number(banditsSlider.value) || 0;
        const hireCost = (bandits * banditPrice + Number(general) * generalPrice) * 2;
        const nextChange = (Number(balance.playerMoneyNextMove) || 0)
            - bandits * banditPrice - Number(general) * generalPrice;
        modal.querySelector("#hireCurrentMoney").textContent = formatMoney(moneyNow);
        modal.querySelector("#hireCost").textContent = hireCost > 0 ? `−${formatMoney(hireCost)}` : formatMoney(0);
        modal.querySelector("#hireNextChange").textContent = formatMoney(nextChange, true);
        modal.querySelector("#hireAfterNext").textContent = formatMoney(moneyNow - hireCost + nextChange);
        hireButton.disabled = (bandits <= 0 && !general) || hireCost > moneyNow;
    };
    banditsSlider.addEventListener("input", updateHirePreview);
    generalCheckbox?.addEventListener("change", updateHirePreview);
    updateHirePreview();

    modal.querySelector("#hireConfirmButton").addEventListener("click", () => {
        const selectedHire = {
            roomID: hireInfo.roomID,
            terrID: hireInfo.terrID,
            hireGeneral: hireInfo.hireGeneral
                && modal.querySelector("#hireGeneral").checked,
            hireBandits: Number(banditsSlider.value)
        };

        const totalCost = (selectedHire.hireBandits * banditPrice + Number(selectedHire.hireGeneral) * generalPrice) * 2;
        if (totalCost > moneyNow) return;

        if (reqHire(selectedHire)) closeWindow();
    });
}

export function animation_hireGeneral(gotHireInfo){
    if (gotHireInfo?.hireGeneral !== true) return;
    //create General tocken
    const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(gotHireInfo.playerID));
    if (!player?.generals?.length || !activeMapData) return;
    const playerRGBcolor = hexToRgb(player.color) ?? {r: 120, g: 120, b: 120};
    const index = player.generals.length - 1;

    const general = player.generals[index];
    const position = activeMapData.territories.find(ter => Number(ter.id) === Number(general.pos))?.generals;
    if (!position) return;
    const token = createGeneralToken(player.id, playerRGBcolor, markerSize*scale, index + 1);
    token.setAttribute("transform", `translate(${position[0]*scale} ${position[1]*scale})`);

    //createGeneralToken(gotHireInfo.playerID, playerRGBcolor, size, index)

}

export function animation_hireBandits(gotHireInfo){
    const token = document.getElementById(`t_${gotHireInfo.terrID}_bandit`);
    const toText = token?.querySelector("text");
    const territory = activeGameState?.territoriesState?.find(t => Number(t.id) === Number(gotHireInfo.terrID));
    if (toText && territory) toText.textContent = String(territory.bandits);
}
/*
============================================================
========================  ALLGEMEIN  =======================
============================================================
*/


export function showAllTerrTarget(terrInfo){
    let allNeighborTerrId = activeMapData?.territories?.find(item => Number(item.id) === Number(terrInfo.id))?.neighbors ?? [];
    allNeighborTerrId.forEach(neighborID => {colorPolygon(neighborID,0,0,0,0.5); });


};

export function showBattleRetreatTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID));
    const color = player?.color ? hexToRgb(player.color) : null;
    const rgb = color ?? { r: 235, g: 220, b: 185 };
    territoryIDs.forEach(territoryID => colorPolygon(territoryID, rgb.r, rgb.g, rgb.b, 0.9));
}

export function showPrisonReleaseTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    territoryIDs.forEach(id => colorPolygon(id, color.r, color.g, color.b, 0.9));
}

export function showWageLossTargets(territoryIDs = [], remaining = 0, playerID = null) {
    clearAllTerrTarget();
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    const svg = document.getElementById("polygonSvg");
    territoryIDs.forEach(id => {
        const polygon = document.getElementById(`t_${id}_plg`);
        if (!polygon) return;
        colorPolygon(id, color.r, color.g, color.b, 0.8);
        polygon.setAttribute("pointer-events", "all");
        svg?.appendChild(polygon);
    });
    showMapSelectionHint(`Нужно убрать ещё ${remaining} бандитов. Снимайте по одному с территории с наибольшим числом бандитов. При равенстве выберите, с какой начать.`);
}

export function showInitialSetupTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    const svg = document.getElementById("polygonSvg");
    territoryIDs.forEach(id => {
        const polygon = document.getElementById(`t_${id}_plg`);
        if (!polygon) return;
        colorPolygon(id, color.r, color.g, color.b, 0.9);
        polygon.setAttribute("pointer-events", "all");
        // Raise legal placement polygons above overlapping polygons so clicks match their visible territory.
        svg?.appendChild(polygon);
    });
}

export function showDoubleAttackTargets(territoryIDs = []) {
    clearAllTerrTarget();
    const svg = document.getElementById("polygonSvg");
    for (const territoryID of territoryIDs) {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(territoryID));
        const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(territory?.owner));
        const rgb = hexToRgb(player?.color ?? "#dfc28c") ?? { r: 223, g: 194, b: 140 };
        const polygon = document.getElementById(`t_${territoryID}_plg`);
        if (!polygon) continue;
        colorPolygon(territoryID, rgb.r, rgb.g, rgb.b, 0.48);
        polygon.setAttribute("pointer-events", "all");
        // Selected territories sit above overlapping unselected map polygons, so their click handler wins.
        svg?.appendChild(polygon);
    }
}

export function showMapSelectionHint(message) {
    document.getElementById("doubleAttackMapHint")?.remove();
    const hint = document.createElement("div");
    hint.id = "doubleAttackMapHint";
    hint.textContent = message;
    document.getElementById("gameScreen")?.appendChild(hint);
}

export function closeMapSelectionHint() {
    document.getElementById("doubleAttackMapHint")?.remove();
}

export function showInitialSetupPrompt({ playerName, message }) {
    document.getElementById("initialSetupPromptOverlay")?.remove();
    document.getElementById("initialSetupPromptWindow")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "initialSetupPromptOverlay";
    const modal = document.createElement("section");
    modal.id = "initialSetupPromptWindow";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "initialSetupPromptTitle");
    modal.innerHTML = `
        <h2 id="initialSetupPromptTitle">Стартовая расстановка</h2>
        <p class="initialSetupPromptPlayer"></p>
        <p class="initialSetupPromptMessage"></p>
        <button type="button" id="initialSetupPromptContinue">Понятно</button>`;
    modal.querySelector(".initialSetupPromptPlayer").textContent = playerName;
    modal.querySelector(".initialSetupPromptMessage").textContent = message;
    const close = () => { overlay.remove(); modal.remove(); };
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#initialSetupPromptContinue").addEventListener("click", close);
    document.body.append(overlay, modal);
}

export function closeInitialSetupPrompt() {
    document.getElementById("initialSetupPromptOverlay")?.remove();
    document.getElementById("initialSetupPromptWindow")?.remove();
}

export function clearAllTerrTarget(){
    const svg = document.getElementById("polygonSvg");
    activeMapData?.territories?.forEach(terr => {
        colorPolygon(terr.id,0,0,0,0);
        const polygon = document.getElementById(`t_${terr.id}_plg`);
        polygon?.removeAttribute("pointer-events");
        if (polygon && svg) svg.appendChild(polygon);
    });
    closeMapSelectionHint();
}

