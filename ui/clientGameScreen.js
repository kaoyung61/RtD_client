import {askRoomState, askMapData} from "../clientRequestFromServer.js";
import {territoryOnClick} from "../clientGameLogic.js"
import { activeTerritoriesState, activeGameState } from "../clientGameLogic.js"
import { getDeviceAccounts } from "../clientNetwork.js";
import { reqMoveFromTo, reqAttackFromTo, reqHire, askNextPhase,
    requestBattleRoll, requestBattleRetreat,
    beginBattleMapChoice, beginDoubleAttackSelection, respondDoubleAttack } from "../clientGameLogic.js"

const markerSize=200;
const defaultPrisonSlots = [
    { bandits: [1580, 4200], boss: [1670, 4290], generals: [[1600, 4390], [1620, 4390]] },
    { bandits: [1350, 4420], boss: [1530, 4510], generals: [[1350, 4610], [1370, 4610]] },
    { bandits: [1140, 4640], boss: [1310, 4700], generals: [[1130, 4750], [1150, 4750]] }
];
let scale = 1;
const autoBattleRollTimers = new Map();
let lastAnimatedBattleRoundKey = null;
let lastPoliceTensionReportKey = null;
let battleRoundPresentationUntil = 0;
let battleRoundPresentationTimer = null;
let battleRoundMarkTimer = null;
let battleRoundResultTimer = null;
let battleCompletionTimer = null;
let deferredBattleUpdate = null;
let pendingPoliceTensionReport = null;
let lastShownGloryWinner = null;
const shownBattleGloryAwards = new Set();
export let activeMapData;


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
                <button id="next-btn" class="bottom-btn">Next</button>
            </div>

        </div>
    `;
    document.getElementById("next-btn").addEventListener("click", nextButtonClick);
    // The map scaler needs a visible, laid-out container to compute non-zero dimensions.
    showGameScreen();

    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    let mapData = JSON.parse(localStorage.getItem("mapData_"+activeRoom.map));

    if (mapData) {
        // Connect to the active room
        createMap(mapData);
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

export function showQuestCompletionPrompt(questText, onAccept, onDecline, playerLabel = null) {
    document.getElementById("questCompletionOverlay")?.remove();
    document.getElementById("questCompletionWindow")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "questCompletionOverlay";
    overlay.className = "modal-overlay questCompletionOverlay";
    const modal = document.createElement("section");
    modal.id = "questCompletionWindow";
    modal.className = "modalWindow questCompletionWindow";
    const title = document.createElement("h2");
    title.textContent = "Ура, ты выполнил квест!";
    if (playerLabel) {
        const player = document.createElement("small");
        player.className = "questCompletionPlayer";
        player.textContent = playerLabel;
        modal.append(title, player);
    } else {
        modal.append(title);
    }
    const description = document.createElement("p");
    description.textContent = questText;
    const question = document.createElement("p");
    question.textContent = "Засчитать его и получить очко славы?";
    const actions = document.createElement("div");
    actions.className = "questCompletionActions";
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = "gameModalButton";
    accept.textContent = "Да, засчитать";
    const decline = document.createElement("button");
    decline.type = "button";
    decline.className = "gameModalButton gameModalButtonSecondary";
    decline.textContent = "Нет, выбрать другой";
    actions.append(accept, decline);
    modal.append(description, question, actions);

    let finished = false;
    const close = callback => {
        if (finished) return;
        finished = true;
        overlay.remove();
        modal.remove();
        callback?.();
    };
    accept.addEventListener("click", () => close(onAccept));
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
	let terrPolygon=document.getElementById('t_'+terrID+'_plg');
	if (!terrPolygon) return;
	let colorPen="rgba("+r+", "+g+", "+b+", "+a/3+")";
	let colorFill="rgba("+r+", "+g+", "+b+", "+a+")";
	terrPolygon.setAttribute("fill", colorFill); // Прозрачная заливка
	terrPolygon.setAttribute("stroke", colorPen); // Черный контур
	terrPolygon.setAttribute("filter", "url(#blur)"); // Применение фильтра размытия
};

function updateTerritory(territoryId, playerRGBcolor, banditsCount) {
	const object = document.getElementById(`t_${territoryId}_bandit`);
	if (!object) return;

	const elements = object.querySelectorAll("circle, polygon, path");
	if (!elements.length) return;

	const colorFill = `rgba(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b}, 1)`;
	const brightness = (playerRGBcolor.r * 299 + playerRGBcolor.g * 587 + playerRGBcolor.b * 114) / 1000;
	const contrastColor = brightness < 128 ? "white" : "black";

	elements.forEach(element => {
		element.setAttribute("fill", colorFill);
		element.setAttribute("stroke", "black");
	});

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

function createGeneralToken(playerId, playerRGBcolor, size, index) {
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
    shape.setAttribute("fill", `rgb(${playerRGBcolor.r},${playerRGBcolor.g},${playerRGBcolor.b})`);
    shape.setAttribute("stroke", "black");
    shape.setAttribute("stroke-width", "2");

    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("dominant-baseline", "central");
    label.setAttribute("font-size", size * .8);
    label.textContent = "G";

    g.append(circle, shape, label);
    svg.appendChild(g);

    return g;
}

export function createMap(mapData) {
    if (/CrimeCity_2(?:_Map)?\.png/i.test(mapData.mapImage ?? "")) {
        mapData.prison ??= {};
        mapData.prison.slots ??= defaultPrisonSlots;
    }
    activeMapData=mapData;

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

			// Добавляем обработчик события клика
			polygon.addEventListener("click", function(e) {
					e.stopPropagation(); // Останавливаем всплытие события
					polygonClick(territory.id); // Передаем имя территории в обработчик
			});

			// Добавляем полигон в SVG после завершения обработки
			svg.appendChild(polygon);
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
        const banditToken = document.getElementById(`t_${territory.id}_bandit`);
        if (!banditToken) return;
        banditToken.style.display = "";
        if (territory.owner === -1) {
            updateTerritory(territory.id, policeColor, Number(territory.bandits) || 15);
        } else if (territory.owner === -2){
            updateTerritory(territory.id, policeColor, Number(territory.bandits) || 30);
        } else if (territory.owner === 0){
            updateTerritory(territory.id,noOneColor,"-");
            banditToken.style.display = "none";
        }else {
        const owner = playersState.find(p => Number(p.id) === Number(territory.owner));
        let ownerColor = hexToRgb(owner?.color ?? "#777777");
        updateTerritory(territory.id,ownerColor,territory.bandits);
        }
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
    const calculatedMonopoly = [...regions.values()].filter(group => group.total === 8 && group.owned === 8).length;
    const playerTerritories = ownedTerritories.length;
    const playerBandits = ownedTerritories.reduce((sum, territory) => sum + (Number(territory.bandits) || 0), 0)
        + (PlayerInfo.prisoners ?? []).reduce((sum, batch) => sum + (Number(batch.bandits) || 0), 0);
    const playerGenerals = PlayerInfo.generals?.length ?? 0;
    const playerMonopoly = calculatedMonopoly;
    const legalIncome = Number(balance.legalIncome ?? 200);
    const playerMoneyNextMove = (
        playerTerritories * (Number(prices.territoriesPrice) || 0)
        + playerMonopoly * (Number(prices.monopolyPrice) || 0)
        + legalIncome
        + playerBandits * (Number(prices.banditsPrice) || 0)
        + playerGenerals * (Number(prices.generalsPrice) || 0)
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
            <div id="boss-name">Имя: ${PlayerInfo.name}</div>
						<div id="boss-life">Жизни босса: ${PlayerInfo.life}</div>
						<div id="boss-money">Баланс: ${money} 000 $</div>
						<div id="boss-next">След. ход: ${nextMoveSign} ${nextMoveMoney} 000 $</div>

        </div>
        <div class="boss-column" id="boss-column-right">
            <div id="boss-territory">Территорий: ${playerTerritories}</div>
            <div id="boss-monopoly">Монополии: ${playerMonopoly}</div>
            <div id="boss-bandits">Бандиты: ${playerBandits}</div>
            <div id="boss-bandits">Generals: ${playerGenerals}</div>
        </div>
    `;
    renderGloryLeaderboard();
    showGloryVictory(activeGameState?.gameState?.gameResult ?? activeGameState?.gameState?.gloryWinner);
};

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
    const gameState = activeGameState?.gameState;
    if (gameState?.gameResult || gameState?.gloryWinner) {
        const result = gameState.gameResult;
        const winner = result?.winner ?? gameState.gloryWinner;
        const label = result?.type === "police_overrun" ? "поражение: полиции слишком много"
            : winner?.playerName ?? `победил игрок ${winner?.playerID}`;
        if (gameStatusText) gameStatusText.textContent = `Игра завершена · ${label}`;
        return;
    }
    const phase = typeof gameState?.activePhase === "number"
        ? activeGameState?.gameSettings?.phaseOrder?.[gameState.activePhase] : gameState?.activePhase;
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(gameState?.activePlayer));
    const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём" };
    const label = player?.name
        ? `${player.name} · ${phaseLabels[phase] ?? phase ?? "Ход"}`
        : playerText;
    if (gameStatusText) gameStatusText.textContent = label;
}

export function showPoliceTensionReport(tension) {
    if (!tension) return;
    if (document.getElementById("battleWindow")) {
        pendingPoliceTensionReport = { tension, raid: tension.raid ?? null };
        return;
    }
    const reportKey = String(tension.id ?? `${tension.levelBefore}:${tension.level}:${tension.die}`);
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
    const dice = tension.die == null ? "" : renderBattleDice([tension.die]);
    const level = Number(tension.level ?? tension.currentLevel ?? 0);
    const levelBefore = Math.max(0, Number(tension.levelBefore) || 0);
    const levelChange = Number(tension.levelChange) || 0;
    const remaining = Math.max(0, raidThreshold - level);
    const pluralPoints = remaining === 1 ? "пункт" : remaining > 1 && remaining < 5 ? "пункта" : "пунктов";
    const nextRaidText = tension.raidTriggered
        ? `Порог рейда: ${raidThreshold} · рейд начался`
        : `Порог рейда: ${raidThreshold} · осталось ${remaining} ${pluralPoints}`;
    const reason = tension.attacked
        ? `Полиция: на кубике выпало ${tension.die}.\nУровень полиции повышается на ${levelChange}.`
        : `Фаза атаки: нападения не было.\nПолиция: на кубике выпало ${tension.die}.\n${Number(tension.die) === 1
            ? levelBefore > 0 ? "Уровень полиции уменьшается на 1." : "Уровень полиции остаётся на нуле."
            : "Уровень полиции не меняется."}`;
    const raid = tension.raid;
    const raidMessage = tension.raidTriggered
        ? raid?.territoryID !== undefined
            ? `Порог ${raidThreshold} достигнут. Полиция проводит рейд на территории ${raid.territoryID}.`
            : "Порог достигнут. Полиция проводит рейд, но территорию определить не удалось."
        : "";
    modal.innerHTML = `<h2>Фаза полиции</h2>
        <p class="policeTensionLevels">${tension.levelBefore ?? 0}<span>${levelChange > 0 ? "+" : levelChange < 0 ? "−" : ""}${Math.abs(levelChange)} →</span>${tension.level}</p>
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
    if (tension.die != null) animatePoliceTensionDie(modal, Number(tension.die));
}

async function animatePoliceTensionDie(modal, result) {
    const cube = modal.querySelector(".policeDiceResults .battleDieCube");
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
        <div class="moveWindowTitle">Баланс за ход</div>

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
    //console.log (gotMoveInfo);
    let allNeighborTerrId = activeMapData.territories.find(item => item.id === gotMoveInfo.fromTerrID).neighbors;
    let myNeighborTerr=[];

    allNeighborTerrId.forEach(neighborID => {
        if (activeTerritoriesState.find(item => item.id === neighborID).owner===gotMoveInfo.terrOwner){myNeighborTerr.push (neighborID) };
    });

    let myColor = hexToRgb(activeGameState.playersState.find(item => item.id === gotMoveInfo.terrOwner).color);
    myNeighborTerr.forEach(neighborID => {
        colorPolygon(neighborID,myColor.r,myColor.g,myColor.b,0.5)
    });


};


export function showMoveWindow(gotMoveInfo) {
    const overlay = document.createElement("div");
    overlay.id = "moveOverlay";
    const modal = document.createElement("div");
    modal.id = "moveWindow";
    modal.className = "modalWindow attackWindow";

    modal.innerHTML = `
        <div class="moveWindowTitle">Перемещение: ${gotMoveInfo.fromTerrID} → ${gotMoveInfo.toTerrID}</div>
        <div class="moveOptions attackOptions">
            <label><input type="checkbox" id="moveBoss" ${!gotMoveInfo.activeBoss ? "disabled" : ""}> Boss</label>
            <label><input type="checkbox" id="moveGeneral" ${!gotMoveInfo.activeGeneral ? "disabled" : ""}> General</label>
        </div>
        <label class="doubleAttackSliderLabel"><span>Бандиты: <strong><span id="moveBanditsValue">0</span> / ${gotMoveInfo.activeBandits}</strong></span><input type="range" id="moveBandits" min="0" max="${gotMoveInfo.activeBandits}" value="0"></label>
        <div id="moveGarrisonHint">На территории останется бандитов: ${gotMoveInfo.totalBandits}</div>
        <div class="doubleAttackActions"><button class="gameModalButton" id="moveButton" type="button">Передвинуть</button><button class="gameModalButton gameModalButtonSecondary" id="moveCancelButton" type="button">Отмена</button></div>
    `;
    modal.addEventListener("click", event => event.stopPropagation());
    const close = () => { overlay.remove(); modal.remove(); };
    overlay.addEventListener("click", close);

    document.body.append(overlay, modal);

    const banditsSlider = document.getElementById("moveBandits");
    const banditsValue = document.getElementById("moveBanditsValue");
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
            bandits:Number(document.getElementById("moveBandits").value),
            boss : document.getElementById("moveBoss").checked,
            general : document.getElementById("moveGeneral").checked,
        }

        reqMoveFromTo(movement);

        close();
    });
}


export function animation_moveBoss(input){

    let bossPosition = activeMapData.territories.find(ter => ter.id === input.toTerrID).boss;
    const bossToken = document.getElementById(`p_${input.playerID}_boss`);
    bossToken.setAttribute("transform",`translate(${bossPosition[0]*scale} ${bossPosition[1]*scale})`);

}

export function animation_moveGeneral(input) {
    console.log("[ FUNC ] animation_moveGeneral(input)", input);
    const player = activeGameState.playersState.find(pl => pl.id === input.playerID); //activeGameState.playersState is already updatet
    const generalID = player.generals.findIndex(g => Number(g.pos) === Number(input.toTerrID));
    const newGeneralPosition = activeMapData.territories.find(ter => ter.id === input.toTerrID).generals;
    const generalToken = document.getElementById(`p_${input.playerID}_general_${generalID + 1}`);

    if (generalID === -1 || !generalToken || !newGeneralPosition) return;

    generalToken.setAttribute("transform", `translate(${newGeneralPosition[0] * scale} ${newGeneralPosition[1] * scale})`);
}

export function animation_moveBandits(input) {
    const from = activeGameState.territoriesState.find(t => t.id === input.fromTerrID);
    const to = activeGameState.territoriesState.find(t => t.id === input.toTerrID);
    const player = activeGameState.playersState.find(p => p.id === input.playerID);

    //from.bandits -= input.bandits;
    //from.activeBandits -= input.bandits;

    const fromObject = document.getElementById(`t_${input.fromTerrID}_bandit`);
    const toObject = document.getElementById(`t_${input.toTerrID}_bandit`);
    const fromText = fromObject?.querySelector("text");

    if (fromText) fromText.textContent = from.bandits;
    if (!fromObject || !toObject) return;

    const svg = fromObject.ownerSVGElement;
    const fromBox = fromObject.getBBox();
    const toBox = toObject.getBBox();

    const fromPoint = svg.createSVGPoint();
    fromPoint.x = fromBox.x + fromBox.width / 2;
    fromPoint.y = fromBox.y + fromBox.height / 2;

    const toPoint = svg.createSVGPoint();
    toPoint.x = toBox.x + toBox.width / 2;
    toPoint.y = toBox.y + toBox.height / 2;

    const start = fromPoint.matrixTransform(fromObject.getCTM());
    const end = toPoint.matrixTransform(toObject.getCTM());

    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");

    let playerRGBcolor =hexToRgb(player.color)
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
    group.style.transition = "transform 1s ease-in-out";

    requestAnimationFrame(() => {
        group.setAttribute("transform", `translate(${end.x} ${end.y})`);
    });

    setTimeout(() => {
        group.remove();
        const toText = toObject.querySelector("text");
        if (toText) toText.textContent = to.bandits;
    }, 1000);
}







/*
============================================================
=========================  ATTACK  =========================
============================================================
*/


export function showAttackTerrTarget(gotAttackInfo){

    //console.log(activeMapData)
    let allNeighborTerrId = activeMapData.territories.find(item => item.id === gotAttackInfo.fromTerrID).neighbors;
    //console.log(allNeighborTerrId)

    let myNeighborTerr=[];

    allNeighborTerrId.forEach(neighborID => {
        if (activeTerritoriesState.find(item => item.id === neighborID).owner!==gotAttackInfo.terrOwner){myNeighborTerr.push (neighborID) };
    });

    //console.log(activeMapData);

    myNeighborTerr.forEach(neighborID => {
        let enemyID = activeTerritoriesState.find(item => item.id === neighborID).owner;
        //console.log("Terr ",neighborID," Owner: ",enemyID);
        let enemyColor;
        if (enemyID>0){
            enemyColor = hexToRgb(activeGameState.playersState.find(item => item.id === enemyID).color);
            enemyColor.a = 0.8;
        } else if(enemyID<0) {enemyColor= {r:0,g:0,b:0,a:0.8}
        } else {enemyColor= hexToRgb(activeGameState.playersState.find(item => item.id === gotAttackInfo.terrOwner).color);}

        colorPolygon(neighborID,enemyColor.r,enemyColor.g,enemyColor.b,1);
    });
    return true;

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
        <div class="moveBandits">Бандиты: <span id="attackBanditsValue">0</span> / ${Math.max(0, gotAttackInfo.totalBandits - 1)} доступно для отправки
            <input type="range" id="attackBandits" min="0" max="${Math.max(0, gotAttackInfo.totalBandits - 1)}" value="0">
        </div>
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
    const button = modal.querySelector("#attackButton");
    const doubleButton = modal.querySelector("#doubleAttackButton");
    const emptyTerritoryHint = gotAttackInfo.captureEmpty
        ? '<div id="attackEmptyTerritoryHint">Для захвата пустой территории нужно отправить минимум 3 бандитов.</div>' : "";
    if (emptyTerritoryHint) modal.querySelector("#attackGarrisonHint").insertAdjacentHTML("beforebegin", emptyTerritoryHint);
    const updateSelection = () => {
        const selectedBoss = Number(boss.checked);
        const selectedGeneral = Number(general.checked);
        const maxBandits = Math.max(0, Math.min(gotAttackInfo.totalBandits - 1,
            sourceUnits - selectedBoss - selectedGeneral - 1));
        slider.max = String(maxBandits);
        if (Number(slider.value) > maxBandits) slider.value = String(maxBandits);
        modal.querySelector("#attackBanditsValue").textContent = slider.value;
        const selected = Number(slider.value) + selectedBoss + selectedGeneral;
        button.disabled = selected < 1 || selected >= sourceUnits
            || (gotAttackInfo.captureEmpty && Number(slider.value) < 3);
        doubleButton.disabled = selected < 1 || selected >= sourceUnits;
        modal.querySelector("#attackGarrisonHint").textContent = `На территории останется бандитов: ${gotAttackInfo.totalBandits - Number(slider.value)}`;
    };
    slider.addEventListener("input", updateSelection);
    boss.addEventListener("change", updateSelection);
    general.addEventListener("change", updateSelection);
    updateSelection();
    button.addEventListener("click", () => {
        reqAttackFromTo({
            fromTerrID: gotAttackInfo.fromTerrID,
            toTerrID: gotAttackInfo.toTerrID,
            bandits: Number(slider.value),
            boss: boss.checked,
            general: general.checked,
            generalIndex: gotAttackInfo.generalIndex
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

export function showDoubleAttackOfferComposer({ maxBandits = 0, hasBoss = false, generalIndexes = [], title = "Состав союзника", onSubmit, onCancel }) {
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    modal.innerHTML = `<div class="moveWindowTitle">${title}</div>
        <label class="doubleAttackSliderLabel"><span>Бандиты <strong><span id="doubleBanditValue">0</span> / ${maxBandits}</strong></span><input id="doubleBandits" type="range" min="0" max="${maxBandits}" value="0"></label>
        <div class="doubleAttackForceChecks"><label><input id="doubleBoss" type="checkbox" ${hasBoss ? "" : "disabled"}> Босс</label>
        <label><input id="doubleGeneral" type="checkbox" ${generalIndexes.length ? "" : "disabled"}> Генерал</label></div>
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
    };
    bandits.addEventListener("input", update); boss.addEventListener("change", update); general.addEventListener("change", update); update();
    modal.querySelector("#doubleCancel").addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    modal.querySelector("#doubleSubmit").addEventListener("click", () => {
        onSubmit?.({ bandits: Number(bandits.value), boss: boss.checked, general: general.checked, generalIndex: general.checked ? Number(generalIndexes[0]) : null });
        overlay.remove(); modal.remove();
    });
}

function escapeModalText(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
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
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(info.helperTerrID));
        const helper = activeGameState?.playersState?.find(item => Number(item.id) === Number(territory?.owner));
        const generals = (helper?.generals ?? []).map((g, index) => Number(g.pos) === Number(info.helperTerrID) ? index : -1).filter(index => index >= 0);
        const hasBoss = Number(helper?.boss?.pos) === Number(info.helperTerrID);
        const units = (Number(territory?.bandits) || 0) + generals.length + Number(hasBoss);
        showDoubleAttackOfferComposer({ title: "Ваше встречное предложение", maxBandits: Math.min(Number(territory?.bandits) || 0, Math.max(0, units - 1)), hasBoss, generalIndexes: generals,
            onSubmit: offer => respondDoubleAttack(roomID, info.negotiationID, "counter", offer, actorID),
            onCancel: () => showDoubleAttackNegotiation(info, roomID, actorID) });
    };
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    const force = [
        `${Number(info.offer?.bandits) || 0} бандитов`,
        ...(info.offer?.general ? ["генерал"] : []),
        ...(info.offer?.boss ? ["босс"] : [])
    ];
    const organizerTerritory = info.fromTerrID ?? "?";
    const organizerTitle = Number(actorID) === Number(info.organizerID) ? "Вы отправляете" : `${escapeModalText(name)} отправляет`;
    const helperTitle = Number(actorID) === Number(info.organizerID) ? `${escapeModalText(helperName)} отправляет` : "Вы отправляете";
    const offerSummary = Number(actorID) === Number(info.organizerID)
        ? `${escapeModalText(helperName)} предлагает этот отряд`
        : "Вас просят отправить этот отряд";
    const route = `<div class="doubleAttackRoute">
        ${doubleAttackTerritoryCard(organizerTerritory, organizerTitle)}
        <span class="doubleRouteJoin" aria-hidden="true">+</span>
        ${doubleAttackTerritoryCard(info.helperTerrID, helperTitle)}
        <span class="doubleRouteArrow" aria-hidden="true">→</span>
        ${doubleAttackTerritoryCard(info.targetID, "Общая цель")}
    </div>`;
    modal.innerHTML = `<div class="moveWindowTitle">${isCounter ? "Встречное предложение" : "Приглашение к двойной атаке"}</div>
        <p class="doubleAttackIntro"><strong>${isCounter ? "Обсуждение состава атаки" : `${escapeModalText(name)} приглашает вас`}</strong></p>
        ${route}
        <div class="doubleForceSummary"><span>${offerSummary}</span><strong>${force.map(escapeModalText).join(" · ")}</strong></div>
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
    if (battleCompletionTimer) clearTimeout(battleCompletionTimer);
    battleRoundPresentationTimer = null;
    battleRoundMarkTimer = null;
    battleRoundResultTimer = null;
    battleCompletionTimer = null;
    battleRoundPresentationUntil = 0;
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

function battleSideStats(item, battle, currentRound, animateRound = false) {
    const isDoubleAttack = item.role === "attacker" && battle.isDoubleAttack;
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
        const rollerID = currentRound?.attackerRollerID ?? battle.nextAttackerRollerID;
        const participantColor = participant => activeGameState?.playersState?.find(player => Number(player.id) === Number(participant.playerID))?.color || sideColor;
        const bandits = liveParticipants.map(participant => battleUnitBadge("bandits", (Number(participant.bandits) || 0) + (animateRound ? Number((currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID))?.bandits) || 0 : 0), participantColor(participant), false, Number(participant.playerID) === Number(rollerID), participant.playerID)).join("");
        const generals = liveParticipants.map(participant => battleUnitBadge("general", (participant.generals?.length || 0) + (animateRound ? (currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID))?.generals?.length || 0 : 0), participantColor(participant), false, Number(participant.playerID) === Number(rollerID), participant.playerID)).join("");
        const bosses = liveParticipants.map(participant => {
            const currentLoss = (currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID));
            const count = animateRound && currentLoss?.boss ? 1 : Number(Boolean(participant.boss || participant.bossWounded));
            return battleUnitBadge("boss", count, participantColor(participant), Boolean(participant.bossWounded && !animateRound), Number(participant.playerID) === Number(rollerID), participant.playerID);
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
            Boolean(side.bossWounded && !animateRound)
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

function getAutoBattleRoll(playerID) {
    return localStorage.getItem(`battleAutoRoll_${playerID}`) === "true";
}

export function showBattleWindow(battle, myPlayerId) {
    if (!battle) return closeBattleWindow();
    if (battle.status === "complete" && Array.isArray(battle.gloryAwards)) {
        for (const [index, award] of battle.gloryAwards.entries()) {
            if (Number(award.playerID) !== Number(myPlayerId)) continue;
            const awardKey = `${battle.id}:${index}:${award.playerID}:${award.amount}`;
            if (shownBattleGloryAwards.has(awardKey)) continue;
            shownBattleGloryAwards.add(awardKey);
            showGloryAwardNotice(award.amount, award.reason);
        }
    }
    const currentRound = battle.currentRound;
    const roundKey = currentRound ? `${battle.id}:${currentRound.roundNumber}` : null;
    const existingWindow = document.getElementById("battleWindow");
    if (roundKey && roundKey === lastAnimatedBattleRoundKey
        && Date.now() < battleRoundPresentationUntil
        && existingWindow) {
        deferredBattleUpdate = { battle, myPlayerId };
        existingWindow.dataset.battleStatus = battle.status;
        return;
    }
    const normalizedRoundKey = roundKey ?? "";
    const presentationUnlock = Boolean(existingWindow?.dataset.battlePresentation === "true"
        && Date.now() >= battleRoundPresentationUntil);
    if (existingWindow && existingWindow.dataset.battleId === String(battle.id)
        && existingWindow.dataset.battleRound === normalizedRoundKey
        && existingWindow.dataset.battleStatus === battle.status
        && !presentationUnlock) {
        for (const playerID of (battle.rollReadyPlayers ?? []).map(Number)) {
            const rollButton = existingWindow.querySelector(`.battleRollButton[data-player-id="${playerID}"]`);
            if (rollButton) {
                rollButton.disabled = true;
                const phaseStatus = existingWindow.querySelector(".battlePhaseStatus");
                if (phaseStatus) phaseStatus.textContent = "Ждём второй бросок";
            }
        }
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
    const localPlayerIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (myPlayerId !== null && myPlayerId !== undefined) localPlayerIDs.add(Number(myPlayerId));
    const ready = (battle.rollReadyPlayers || []).map(Number);
    const animateRound = Boolean(roundKey && roundKey !== lastAnimatedBattleRoundKey);
    if (animateRound) modal.classList.add("battleWindowRollingIn");
    modal.dataset.battlePresentation = String(animateRound);
    if (animateRound) {
        lastAnimatedBattleRoundKey = roundKey;
        battleRoundPresentationUntil = Date.now() + 3800;
    }
    const mapChoice = beginBattleMapChoice(battle, myPlayerId);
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
        const auto = getAutoBattleRoll(actionID);
        const sidePlayers = item.role === "attacker" && battle.isDoubleAttack
            ? (item.side.participants ?? []).map(participant => activeGameState?.playersState?.find(entry => Number(entry.id) === Number(participant.playerID))?.name || `Игрок ${participant.playerID}`).join(" + ")
            : player?.name || `Игрок ${item.id || "—"}`;
        const territoryColor = player?.color || "#b89b65";
        let actions = "<p class=\"battleWaiting\">Ожидается решение этого игрока.</p>";
        if (battle.status === "await_rolls" && local) {
            const retreatButtons = battle.isDoubleAttack
                ? (item.side.participants ?? []).filter(participant => localPlayerIDs.has(Number(participant.playerID)) && !participant.retreated).map(participant => `<button type="button" class="battleRetreatButton" data-player-id="${participant.playerID}" ${animateRound ? "disabled" : ""}>Игрок ${participant.playerID}: отступить</button>`).join("")
                : `<button type="button" class="battleRetreatButton" data-player-id="${item.id}" ${animateRound ? "disabled" : ""}>Отступить</button>`;
            actions = !canRoll
                ? `<p class="battleWaiting">Ждём бросок союзника: игрок ${actionID}</p>${retreatButtons}`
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
        <div class="battleMapPrompt" id="battleMapPrompt">${mapChoice ? "Выбор места отступления · отметьте территорию на карте" : ""}</div>`;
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
        localStorage.setItem(`battleAutoRoll_${playerID}`, String(enabled));
        const timer = autoBattleRollTimers.get(playerID);
        if (!enabled && timer) { clearTimeout(timer); autoBattleRollTimers.delete(playerID); }
        if (enabled && !ready.includes(playerID) && !animateRound) {
            rollBattleAfterDiceReturn(modal, battle, playerID);
        }
    }));
    modal.querySelectorAll(".battleRetreatButton").forEach(button => button.addEventListener("click", () =>
        requestBattleRetreat(battle, Number(button.dataset.playerId))));
    for (const item of localChoices.filter(choice => choice.type === "auto")) {
        if (autoBattleRollTimers.has(item.playerID)) continue;
        const timer = setTimeout(() => {
            autoBattleRollTimers.delete(item.playerID);
            if (getAutoBattleRoll(item.playerID) && !ready.includes(item.playerID)) {
                rollBattleAfterDiceReturn(modal, battle, item.playerID);
            }
        }, 650);
        autoBattleRollTimers.set(item.playerID, timer);
    }
    if (battle.status === "complete" && !animateRound) {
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
}

function showGloryAwardNotice(amount, reason) {
    document.getElementById("battleGloryAwardNotice")?.remove();
    const notice = document.createElement("div");
    notice.id = "battleGloryAwardNotice";
    notice.className = "battleGloryAwardNotice";
    const description = reason === "policeDepartmentCaptured" ? "Полицейский департамент захвачен"
        : reason === "policeStationCaptured" ? "Полицейский участок захвачен" : "Награда за бой";
    notice.textContent = `${description} · +${amount} очка славы`;
    document.body.append(notice);
    window.setTimeout(() => notice.remove(), 5000);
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
    banditsSlider.addEventListener("input", () => {
        modal.querySelector("#hireBanditsValue").textContent = banditsSlider.value;
    });

    modal.querySelector("#hireConfirmButton").addEventListener("click", () => {
        const selectedHire = {
            roomID: hireInfo.roomID,
            terrID: hireInfo.terrID,
            hireGeneral: hireInfo.hireGeneral
                && modal.querySelector("#hireGeneral").checked,
            hireBandits: Number(banditsSlider.value)
        };

        reqHire(selectedHire);
        closeWindow();
    });
}

export function animation_hireGeneral(gotHireInfo){
    //create General tocken
    console.log(gotHireInfo);
    let playerRGBcolor = hexToRgb(activeGameState.playersState.find(pl => pl.id === gotHireInfo.playerID).color);
    let index = activeGameState.playersState.find(pl => pl.id === gotHireInfo.playerID).generals.length-1;

    const id = `p_${gotHireInfo.playerID}_general_${index + 1}`;
    let token = createGeneralToken(gotHireInfo.playerID, playerRGBcolor, markerSize*scale, index + 1);
    const position = activeMapData.territories.find(ter => ter.id === gotHireInfo.terrID).generals;
    //console.log(position);
    token.setAttribute("transform", `translate(${position[0]*scale} ${position[1]*scale})`);

    //createGeneralToken(gotHireInfo.playerID, playerRGBcolor, size, index)

}

export function animation_hireBandits(gotHireInfo){
    console.log(gotHireInfo);
    const toText = document.getElementById(`t_${gotHireInfo.terrID}_bandit`).querySelector("text");

    if (toText) {toText.textContent = activeGameState.territoriesState.find(t => t.id === gotHireInfo.terrID).bandits;}
}
/*
============================================================
========================  ALLGEMEIN  =======================
============================================================
*/


export function showAllTerrTarget(terrInfo){
    let allNeighborTerrId = activeMapData.territories.find(item => item.id === terrInfo.id).neighbors;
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
    territoryIDs.forEach(id => colorPolygon(id, color.r, color.g, color.b, 0.8));
    showMapSelectionHint(`Нужно убрать ещё ${remaining} бандитов. Кликните по своей территории с бандитами.`);
}

export function showWageLossPicker(maximum, onConfirm) {
    document.getElementById("wageLossPickerOverlay")?.remove();
    document.getElementById("wageLossPickerWindow")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "wageLossPickerOverlay";
    overlay.className = "modal-overlay";
    const modal = document.createElement("section");
    modal.id = "wageLossPickerWindow";
    modal.className = "modalWindow balanceWindow";
    modal.innerHTML = `<div class="moveWindowTitle">Сколько бандитов снять?</div>
        <div class="balanceRow"><span>Количество</span><strong id="wageLossCount">1</strong></div>
        <input id="wageLossSlider" type="range" min="1" max="${Math.max(1, maximum)}" value="1">
        <button type="button" id="wageLossConfirm">Снять</button>`;
    const close = () => { overlay.remove(); modal.remove(); };
    const slider = modal.querySelector("#wageLossSlider");
    slider.addEventListener("input", () => { modal.querySelector("#wageLossCount").textContent = slider.value; });
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#wageLossConfirm").addEventListener("click", () => {
        const count = Number(slider.value);
        close();
        onConfirm(count);
    });
    document.body.append(overlay, modal);
}

export function showInitialSetupTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    territoryIDs.forEach(id => colorPolygon(id, color.r, color.g, color.b, 0.9));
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

