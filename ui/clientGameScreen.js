// Игровой экран. Карта состоит из рисунка и прозрачного слоя SVG с контурами и фишками. Окна собираются из
// элементов страницы и строк HTML.
// Подключаем обработку ответов сервера из ./clientRequestFromServer.js.
import {askRoomState, askMapData} from "../clientRequestFromServer.js";
// Экран получает положение фигур из игровой логики. По щелчку он передаёт ей выбор игрока, чтобы правила
// проверялись одинаково в разных окнах.
import {territoryOnClick} from "../clientGameLogic.js"
import { activeTerritoriesState, activeGameState } from "../clientGameLogic.js"
import { adminEditGame, adminReplaceQuest } from "../clientGameLogic.js";
import { isCurrentRoomAdmin } from "./clientShell.js";
import { getDeviceAccounts } from "../clientNetwork.js";
import { reqMoveFromTo, reqAttackFromTo, reqHire, askNextPhase,
    requestBattleRoll, requestBattleRetreat, respondBattleRetreat, respondBattleBackshot,
    beginBattleMapChoice, beginDoubleAttackSelection, respondDoubleAttack, chooseDoubleAttackGlory } from "../clientGameLogic.js"

const markerSize=200;
// Исходные координаты карты и размер экрана различаются. Одним масштабом пересчитываем рисунок, границы и
// центры фишек.
let scale = 1;
// Автобросок можно включать отдельно для каждого боя. Сохраняем таймер, чтобы отменить ещё не отправленный
// запрос.
const autoBattleRollTimers = new Map();
// autoBattleRollByBattle — настройки автоматического броска по боям.
const autoBattleRollByBattle = new Map();
// При восстановлении полицейского ответа повторное открытие боя не должно вызвать второй выстрел.
const policeBackshotRecoveryRequests = new Set();
// Номера уже показанных событий помогают отличать новый бросок от повторного получения позиции.
let lastAnimatedBattleRoundKey = null;
// lastPoliceTensionReportKey — ключ отчёта, чтобы не показать его дважды.
let lastPoliceTensionReportKey = null;
// Пока летят кубики, экрану нужно успеть показать попадания и итог. Раздельные таймеры позволяют отменить
// каждый шаг при закрытии боя.
let battleRoundPresentationUntil = 0;
// battleRoundPresentationTimer — таймер очередного шага показа раунда.
let battleRoundPresentationTimer = null;
// battleRoundMarkTimer — таймер очередного шага показа раунда.
let battleRoundMarkTimer = null;
// battleRoundResultTimer — таймер очередного шага показа раунда.
let battleRoundResultTimer = null;
// Выстрел вслед происходит уже после обычного раунда. У него свои кубики и время показа.
let lastAnimatedBackshotKey = null;
// battleBackshotPresentationUntil — время окончания показа, до которого нужно отложить обновление.
let battleBackshotPresentationUntil = 0;
let battleBackshotPresentationTimer = null;
// Итог и новое состояние могут прийти раньше конца анимации. Сохраняем их, чтобы не оборвать показ потерь.
let battleCompletionTimer = null;
// deferredBattleUpdate — обновление боя, ожидающее конца анимации.
let deferredBattleUpdate = null;
// Отчёт полиции ждёт, пока освободится экран. Уже показанные победы и награды не должны появляться при каждой
// перерисовке.
let pendingPoliceTensionReport = null;
// lastShownGloryWinner — запомненный итог для однократного показа.
let lastShownGloryWinner = null;
// shownBattleGloryAwards — уже показанные награды за бой.
const shownBattleGloryAwards = new Set();
// shownDoubleAttackGloryChoices — бои, для которых вопрос о разделе славы уже был показан.
const shownDoubleAttackGloryChoices = new Set();
// По схеме карты находим координаты, а по номеру участка его границу и фишку. При движении отряда достаточно
// обновить две точки.
export let activeMapData;
// territoryPolygons — контуры для быстрого поиска по номеру территории.
const territoryPolygons = new Map();
// banditTokens — фишки бандитов по территориям.
const banditTokens = new Map();
// При входе в комнату создаёт поле и панели. Берёт карту из браузера или просит сервер прислать её. После
// завершения не передаёт вызывающему коду отдельного результата.
export async function createGameScreen(){
    // Если на странице нет места для поля, нельзя поставить туда карту и кнопки. Оставляем причину в журнале
    // браузера.
    const gameScreen = document.getElementById("gameScreen");
    if(!gameScreen){
        console.error("gameScreen not found");
        return;
    }
    //gameScreen.style.display = "none";

    // Заранее готовим отдельные области для карты, сведений об игроке и кнопки перехода между фазами.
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
    // Кнопка должна работать сразу при появлении поля. Первую подпись сверяем с имеющимися сведениями о ходе.
    document.getElementById("next-btn").addEventListener("click", nextButtonClick);
    updateGameStatusText();
    // The map scaler needs a visible, laid-out container to compute non-zero dimensions.
    // После перехода от списка комнат игрок должен увидеть стол и свою карту.
    showGameScreen();

    // Устройство может хранить несколько карт. Ищем рисунок по названию из открытой комнаты.
    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    let mapData = JSON.parse(localStorage.getItem("mapData_"+activeRoom.map));

    // Если схема уже была загружена, можно сразу показать поле.
    if (mapData) {
        // Connect to the active room
        createMap(mapData);
        // Refresh old cached maps that predate the prison-slot metadata.
        // У старой схемы могут отсутствовать места для арестованных. Тогда нужен свежий ответ, иначе тюремные фишки
        // некуда поставить.
        if (!Array.isArray(mapData.prison?.slots) || !mapData.prison.slots.length) {
            askMapData(activeRoom.map);
        }
    // При первом входе без копии просим сервер прислать контуры и координаты.
    } else {
        // Ask for room selection
        askMapData(activeRoom.map);
    }
};

// После получения личных квестов заменяет содержимое панели карточками с заданием и фазой проверки. Значение не
// возвращает.
export function renderQuestCards(cards = []) {
    // Рука могла прийти до создания панели. Уже открытый список очищаем, чтобы смена аккаунта не оставляла чужих
    // карт.
    const panel = document.getElementById("questPanelCards");
    if (!panel) return;
    panel.replaceChildren();
    // Каждому экземпляру даём своё место, даже если у двух заданий одинаковый текст.
    for (const card of cards) {
        // Создаём в item отдельную карточку для одного задания. Ниже добавим к ней текст и момент проверки.
        const item = document.createElement("article");
        item.className = "quest-card";
        // Если описание ещё не получено, номер позволяет различить карты.
        const title = document.createElement("strong");
        title.textContent = card.definition?.text ?? `Квест ${card.questId}`;
        // В phase создаём небольшую подпись, где укажем этап проверки задания.
        const phase = document.createElement("small");
        // Фаза проверки подсказывает, когда игра сможет предложить награду за это задание.
        phase.textContent = `Проверка: ${card.definition?.phase ?? "?"}`;
        item.append(title, phase);
        panel.append(item);
    }
}

// При обновлении славы показывает игроков по убыванию очков, сохраняя исходный порядок в данных. Значение не
// возвращает.
function renderGloryLeaderboard(players = activeGameState?.playersState ?? []) {
    // При отсутствии панели ещё негде показать счёт. Очередь игроков в самой партии должна остаться прежней.
    const panel = document.getElementById("gloryPanelPlayers");
    if (!panel) return;
    // Сортируем копию по убыванию славы. Игрок с наибольшим счётом окажется сверху.
    const sortedPlayers = [...players].sort((a, b) =>
        (Number(b.gloryPoints) || 0) - (Number(a.gloryPoints) || 0)
    );
    // Перед обновлением заменяем старые строки, чтобы полученная награда не создала второго участника с тем же
    // именем.
    panel.replaceChildren();
    for (const player of sortedPlayers) {
        const row = document.createElement("div");
        row.className = "glory-player-row";
        // Цвет в таблице связывает имя игрока с его владениями на карте.
        row.style.setProperty("--glory-player-color", player.color || "#8b7652");
        // В points создаём место для числа очков славы рядом с именем игрока.
        const points = document.createElement("span");
        // Очки выделяем отдельно, чтобы их можно было сравнить даже у игроков с длинными именами.
        points.className = "glory-player-points";
        points.textContent = String(Math.max(0, Number(player.gloryPoints) || 0));
        // Если имя недоступно, номер всё равно позволит узнать, кому принадлежит результат.
        const name = document.createElement("span");
        name.className = "glory-player-name";
        const nameText = document.createElement("span");
        nameText.textContent = player.name ?? `Игрок ${player.id}`;
        name.append(nameText);
        // В одной строке должны оказаться очки и имя одного и того же участника.
        row.append(points, name);
        panel.append(row);
    }
}

// Когда выполнен один или несколько квестов, предлагает выбрать карты для предъявления и передаёт ответ
// обработчику. Значение не возвращает.
export function showQuestCompletionPrompt(questCandidates, onAccept, onDecline, playerLabel = null) {
    // Удаляем прежний вопрос вместе с подложкой. Иначе можно было бы ответить дважды на одну заявку.
    document.getElementById("questCompletionOverlay")?.remove();
    document.getElementById("questCompletionWindow")?.remove();
    // Приводим одно задание и несколько подходящих карт к общему виду для выбора.
    const candidates = Array.isArray(questCandidates) ? questCandidates : [{ questText: questCandidates }];

    // Фон принимает нажатия вне окна. У него своё имя, чтобы его можно было убрать при следующем вопросе.
    const overlay = document.createElement("div");
    overlay.id = "questCompletionOverlay";
    overlay.className = "modal-overlay questCompletionOverlay";
    // Само окно отделяем от фона, чтобы работа с флажками не закрывала выбор.
    const modal = document.createElement("section");
    modal.id = "questCompletionWindow";
    modal.className = "modalWindow questCompletionWindow";
    // При нескольких возможных наградах объясняем, что можно отметить сразу несколько карт.
    const title = document.createElement("h2");
    title.textContent = candidates.length > 1 ? "Выполнено несколько квестов" : "Квест выполнен";
    // На общем экране подписываем, кому предложены эти задания.
    if (playerLabel) {
        // В player создаём подпись с именем того, чей квест можно сейчас предъявить.
        const player = document.createElement("small");
        player.className = "questCompletionPlayer";
        player.textContent = playerLabel;
        modal.append(title, player);
    // Если игрок уже понятен из контекста, оставляем только заголовок.
    } else {
        modal.append(title);
    }
    // Для единственной карты достаточно решения о зачёте. Несколько карт требуют уточнить, какие предъявить.
    const question = document.createElement("p");
    question.textContent = candidates.length > 1
        ? "Отметьте квесты, которые хотите предъявить. По умолчанию выбраны все."
        : "Засчитать этот квест и получить очко славы?";
    // В choices создаём общую область для флажков с заданиями.
    const choices = document.createElement("div");
    // Каждой карте нужен собственный флажок. Нажатие на текст рядом тоже должно менять выбор.
    choices.className = "questCompletionChoices";
    // В selected по умолчанию включаем все задания. Для каждой карты функция возвращает её номер в списке, начиная с
    // нуля.
    const selected = new Set(candidates.map((_, index) => index));
    // Для каждой подходящей карты создаём строку с флажком. candidate содержит саму карту, index нужен для выбора.
    // Результат цикла не используется.
    candidates.forEach((candidate, index) => {
        const label = document.createElement("label");
        label.className = "questCompletionChoice";
        // Сначала предлагаем все подходящие карты. Игрок может снять отметку с тех, которые хочет сохранить.
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;
        // При изменении флажка добавляем или убираем индекс карты в наборе выбранных. Функция ничего не возвращает.
        checkbox.addEventListener("change", () => {
            // В заявку попадут только отмеченные экземпляры. При снятии флажка сразу исключаем номер из выбора.
            if (checkbox.checked) selected.add(index);
            else selected.delete(index);
        });
        // Показываем условие из описания карты, при его отсутствии используем текст события или хотя бы номер
        // задания.
        const text = document.createElement("span");
        text.textContent = candidate.card?.definition?.text
            ?? candidate.questText
            ?? ("Квест " + (candidate.card?.questId ?? ""));
        // Связываем подпись с флажком, чтобы было проще выбрать нужную длинную строку.
        label.append(checkbox, text);
        choices.append(label);
    });
    // Отделяем решение игрока от списка карт. Изменение отметки само по себе не отправляет заявку.
    const actions = document.createElement("div");
    actions.className = "questCompletionActions";
    // Основная кнопка передаёт для проверки только выбранные задания.
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = "gameModalButton";
    accept.textContent = "Предъявить отмеченные";
    // Отказ оставляет карты в руке и закрывает вопрос без начисления славы.
    const decline = document.createElement("button");
    decline.type = "button";
    decline.className = "gameModalButton gameModalButtonSecondary";
    decline.textContent = "Не использовать квест";
    // Сначала даём прочитать условия, затем предлагаем принять или отклонить.
    actions.append(accept, decline);
    modal.append(question, choices, actions);

    // Два быстрых нажатия не должны отправить одну подборку дважды.
    let finished = false;
    // После ответа закрывает окно выбора квестов и ровно один раз вызывает действие для выбранного ответа. Значение
    // не возвращает.
    const close = callback => {
        // Сразу отмечаем вопрос решённым, прежде чем вызвать действие. Оно может открыть следующее окно.
        if (finished) return;
        finished = true;
        // Снимаем и вопрос, и фон, чтобы они не мешали следующему выбору.
        overlay.remove();
        modal.remove();
        callback?.();
    };
    // Восстанавливаем порядок карточек на экране независимо от того, в каком порядке игрок отмечал их.
    accept.addEventListener("click", () => {
        close(() => onAccept?.([...selected].sort((a, b) => a - b).map(index => candidates[index])));
    });
    // Щелчок вне окна равнозначен отказу. Щелчок по флажку внутри окна до фона не доходит.
    decline.addEventListener("click", () => close(onDecline));
    overlay.addEventListener("click", () => close(onDecline));
    modal.addEventListener("click", event => event.stopPropagation());
    // Показываем готовый вопрос только после подключения кнопок ответа.
    document.body.append(overlay, modal);
}

// При нажатии кнопки действия передаёт управление игровой логике. Значение не возвращает.
export function actionButtonClick() {
    // Значение кнопки зависит от текущей игровой фазы.
    actionClick();
}

// При нажатии «Далее» просит игровую логику завершить фазу. Значение не возвращает.
export function nextButtonClick() {
    // Сервер проверит, закончены ли обязательные действия. До ответа прежняя фаза остаётся в силе.
    askNextPhase();
}



// При переходе к партии открывает игровое поле и скрывает стартовый экран. Значение не возвращает.
export function showGameScreen(){
    // При входе за стол поле занимает место стартового меню, чтобы его кнопки не перекрывали карту.
    document.getElementById("gameScreen").style.display = "block";
    document.getElementById("startScreen").style.display = "none";
}

// При изменении размера карты возвращает новые координаты всех углов территории с учётом масштаба.
function scalePolygonPoints(points, scaleFactor) {
    // Переносим каждую вершину границы на экран в том же масштабе, что и рисунок карты.
    return points.map(([x, y]) => [
        // По горизонтали расстояние от левого края меняется пропорционально ширине карты.
        x * scaleFactor,
        // По вертикали применяем тот же коэффициент, чтобы контур не растянулся относительно картинки.
        y * scaleFactor
    ]);
}

// Для подсветки меняет цвет и прозрачность контура территории по её номеру. Значение не возвращает.
function colorPolygon(terrID,r,g,b,a){
	// Находим контур по номеру земли. Если карта ещё не построена, подсвечивать пока нечего.
	let terrPolygon=territoryPolygons.get(Number(terrID)) ?? document.getElementById('t_'+terrID+'_plg');
	if (!terrPolygon) return;
	// Граница втрое прозрачнее заливки, чтобы при подсветке соседей не возникала резкая двойная линия.
	let colorPen="rgba("+r+", "+g+", "+b+", "+a/3+")";
	// Внутренний цвет показывает, какие земли разрешено выбрать.
	let colorFill="rgba("+r+", "+g+", "+b+", "+a+")";
	terrPolygon.setAttribute("fill", colorFill); // Прозрачная заливка
	terrPolygon.setAttribute("stroke", colorPen); // Черный контур
	// Смягчаем край, но оставляем весь участок доступным для щелчка, даже когда заливка почти прозрачна.
	terrPolygon.setAttribute("filter", "url(#blur)"); // Применение фильтра размытия
	terrPolygon.setAttribute("pointer-events", "all");
};

// При обновлении территории меняет её цвет и видимое количество бандитов. Значение не возвращает.
function updateTerritory(territoryId, playerRGBcolor, banditsCount) {
	// Число бандитов меняется чаще самой карты. Обновляем существующую фишку нужного участка.
	const object = banditTokens.get(Number(territoryId)) ?? document.getElementById(`t_${territoryId}_bandit`);
	if (!object) return;

	// Цвет владельца одновременно служит фоном для числа людей.
	const colorFill = `rgba(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b}, 1)`;
	// Глаз сильнее реагирует на зелёный, поэтому при оценке яркости он весит больше красного и синего.
	const brightness = (playerRGBcolor.r * 299 + playerRGBcolor.g * 587 + playerRGBcolor.b * 114) / 1000;
	// На тёмной фишке число читается лучше белым, на светлой чёрным.
	const contrastColor = brightness < 128 ? "white" : "black";
	// Не перекрашиваем цифру в цвет самой фишки. Для фигур оставляем тёмный внешний контур.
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

	// Показываем актуальную численность поверх цвета владельца.
	const text = object.querySelector("text");
	if (text) text.setAttribute("fill", contrastColor);
    if (text) text.textContent=banditsCount;
}

// При построении карты рисует фишку бандитов и подпись с численностью на слое SVG. Значение не возвращает.
function createBanditToken(territoryId, x, y,size) {
	// Имя фишки включает участок. Повторная отрисовка заменит старый гарнизон, не добавляя второй рядом.
	const svg = document.getElementById("polygonSvg");
	const id = `t_${territoryId}_bandit`;

	let element = document.getElementById(id);
	if (element) element.remove();


	// Круг и число объединяем, чтобы они двигались по карте вместе.
	const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
	g.setAttribute("id", id);
	g.setAttribute("class", "map-object");
	// Начало координат группы совпадает с центром гарнизона. Щелчок проходит сквозь фишку к земле под ней.
	g.setAttribute("transform", `translate(${x} ${y})`);
	g.setAttribute("pointer-events", "none");

	// Размер круглой фишки зависит от масштаба карты, а обводка сохраняет её видимость на светлом фоне.
	let shape;
    shape = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    shape.setAttribute("r", size);
	shape.setAttribute("fill", "white");
	shape.setAttribute("stroke", "black");
	shape.setAttribute("stroke-width", "2");
    g.appendChild(shape);

    // Помещаем число в центр круга. Оно останется по центру и при переходе от одной цифры к двум.
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
	label.setAttribute("x", "0");
	label.setAttribute("y", "0");
	label.setAttribute("text-anchor", "middle");
	label.setAttribute("dominant-baseline", "central");
    // Буквы немного меньше радиуса. Временный знак заменится численностью при получении гарнизона.
    label.setAttribute("font-size", size*.8);
	label.textContent = "*";
	g.appendChild(label);

	// По номеру территории фишку можно будет найти при следующем движении или атаке.
	svg.appendChild(g);
    banditTokens.set(Number(territoryId), g);

	//return g;
}

// При создании фигур рисует фишку босса цвета игрока и добавляет её на карту. Значение не возвращает.
function createBossToken(playerId, playerRGBcolor,size) {
	// У игрока один босс, поэтому номер владельца однозначно задаёт его фишку.
	const svg = document.getElementById("polygonSvg");
	const id = `p_${playerId}_boss`;

	// При смене карты не оставляем копию босса на его старом месте.
	let element = document.getElementById(id);
	if (element) element.remove();


	// Фигура и буква двигаются вместе. Временное положение будет заменено координатами босса из партии.
	const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
	g.setAttribute("id", id);
	g.setAttribute("class", "map-object");
	g.setAttribute("transform", `translate(${500} ${500})`);
	// Босс не закрывает доступ к участку под ним.
	g.setAttribute("pointer-events", "none");

	// У босса крупный внешний шестиугольник, чтобы его можно было отличить от обычного бандита.
	let shape;
    const hexSize = size *1.3;
    shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    // Шесть вершин обходим по окружности. Коэффициенты 0,866 и 0,5 дают симметричные наклонные стороны.
    const points = [
        // Верхняя точка расположена прямо над центром на расстоянии hexSize. На экране отрицательное смещение по
        // вертикали ведёт вверх.
        [0, -hexSize],
        // Правый верхний угол отстоит от центра на половину радиуса вверх и примерно на 0,866 радиуса вправо. Для
        // правильного шестиугольника берём половину квадратного корня из трёх.
        [hexSize * 0.866, -hexSize * 0.5],
        // У правого нижнего угла такое же смещение вправо, а по вертикали спускаемся на половину радиуса.
        [hexSize * 0.866, hexSize * 0.5],
        // Нижняя точка находится на одну длину радиуса под центром.
        [0, hexSize],
        // Слева внизу меняем знак горизонтального сдвига, чтобы получить отражение правого нижнего угла.
        [-hexSize * 0.866, hexSize * 0.5],
        // Слева вверху оба сдвига отрицательные. После этой вершины контур замкнётся на верхней точке.
        [-hexSize * 0.866, -hexSize * 0.5]
    ];
    // Заливаем внешнюю часть цветом владельца. Тёмная граница отделяет её от карты.
    shape.setAttribute("points", points.map(p => p.join(",")).join(" "));
    // Закрашиваем фигуру босса цветом игрока, соединяя три составляющие цвета в запись rgb.
    shape.setAttribute("fill", `rgb(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b}, 1)`);
    //shape.setAttribute("fill", "white");
    shape.setAttribute("stroke", "black");
    shape.setAttribute("stroke-width", "2");


    // Светлая середина нужна для контраста с буквой. Края остаются цвета игрока.
    const s = size*.8;
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "0");
    circle.setAttribute("cy", "0");
    circle.setAttribute("r", s);
    //circle.setAttribute("fill", `rgb(${playerRGBcolor.r}, ${playerRGBcolor.g}, ${playerRGBcolor.b},1)`);
    circle.setAttribute("fill", "white");
    circle.setAttribute("stroke", "black");
    circle.setAttribute("stroke-width", "2");


    // Буква в центре помогает отличить босса даже при близких цветах двух игроков.
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
	label.setAttribute("x", "0");
	label.setAttribute("y", "0");
	label.setAttribute("text-anchor", "middle");
	label.setAttribute("dominant-baseline", "central");
    label.setAttribute("font-size", size);
	label.textContent = "B";


	// Сначала рисуем фон, затем середину и надпись поверх неё, чтобы они не спрятались за фигурой.
	g.appendChild(shape);
    g.appendChild(circle);
	g.appendChild(label);

	svg.appendChild(g);

	//return g;
}

// При размещении генерала добавляет его фишку на карту и возвращает группу графических элементов.
function createGeneralToken(playerId, playerRGBcolor, size, index, { police = false } = {}) {
    // Генералов у игрока может быть несколько. В имя фишки включаем и игрока, и порядковый номер командира.
    const svg = document.getElementById("polygonSvg");
    const id = `p_${playerId}_general_${index}`;

    // Перед повторной отрисовкой убираем только эту фигуру.
    let element = document.getElementById(id);
    if (element) element.remove();

    // Детали фишки переносятся вместе, а щелчок должен дойти до территории под ними.
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("id", id);
    g.setAttribute("class", "map-object");
    g.setAttribute("pointer-events", "none");

    // Внешний круг отличает генерала от босса с внешним шестиугольником.
    const sCircle = size * 1.1;
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("r", sCircle);
    circle.setAttribute("fill", "white");
    circle.setAttribute("stroke", "black");
    circle.setAttribute("stroke-width", "2");

    // Внутренний шестиугольник оставляет видимым ободок владельца.
    const hexSize = size * .8;
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    // В points собираем шесть вершин фишки генерала. Для боковых углов берём 0,866 радиуса по горизонтали и половину
    // по вертикали. Знаки выбирают сторону от центра.
    const points = [[0,-hexSize],[hexSize*.866,-hexSize*.5],[hexSize*.866,hexSize*.5],[0,hexSize],[-hexSize*.866,hexSize*.5],[-hexSize*.866,-hexSize*.5]];
    shape.setAttribute("points", points.map(p => p.join(",")).join(" "));
    // Полицейского генерала рисуем чёрным, остальных генералов цветом их владельца.
    shape.setAttribute("fill", police ? "black" : `rgb(${playerRGBcolor.r},${playerRGBcolor.g},${playerRGBcolor.b})`);
    shape.setAttribute("stroke", "black");
    shape.setAttribute("stroke-width", "2");

    // Для полицейской фигуры нужна светлая буква на тёмном фоне.
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("dominant-baseline", "central");
    label.setAttribute("font-size", size * .8);
    if (police) label.setAttribute("fill", "white");
    label.textContent = "G";

    g.append(circle, shape, label);
    svg.appendChild(g);

    // Готовую группу можно поставить либо в гарнизон, либо на место заключённого.
    return g;
}

// После загрузки карты рассчитывает масштаб, накладывает на рисунок области для щелчков и создаёт игровые
// фигуры. Значение не возвращает.
export function createMap(mapData) {
    // Перед сменой карты старые ссылки на контуры и войска уже не подходят.
    activeMapData=mapData;
    territoryPolygons.clear(); banditTokens.clear();

    document.getElementById("map-img").src = "img/MapImg/" + mapData.mapImage;
    // Все координаты в описании местности рассчитаны для исходной ширины и высоты.
    let mapSize = mapData.mapSize;
    //console.log(document.getElementById("map-container").clientHeight);
    //console.log(document.getElementById("map-img").clientHeight);
    //console.log(document.getElementById("map-img").style);
    // Сравниваем, во сколько раз нужно изменить рисунок по каждой оси. Больший коэффициент заполняет поле, даже
    // если часть карты окажется за краем.
    let scaleH = document.getElementById("map-container").clientHeight/mapSize[1];
    // scaleW — отношение доступного размера к размеру карты по одной оси.
    let scaleW = document.getElementById("map-container").clientWidth/mapSize[0];
    scale = Math.max(scaleH, scaleW);
    //console.log("[FUNC] createMap scale=",scale);

    // Используем общий масштаб по обеим осям. Тогда рисунок и зоны нажатия не разъедутся при смене пропорций
    // окна.
    const mapWidth = mapSize[0] * scale;
    // mapHeight — размеры карты для расчёта масштаба.
    const mapHeight = mapSize[1] * scale;

    // У изображения и прозрачного слоя для щелчков должны быть одинаковые размеры.
    const mapImg = document.getElementById("map-img");
    // polygonSVG — контур территории для подсветки и щелчков.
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
	// По одному контуру на участок достаточно и для покраски, и для определения цели щелчка.
	const svg = document.getElementById("polygonSvg");
	// Проходим по массиву данных и создаем полигоны

	// Для каждой территории заменяем прежний контур на новый по текущему масштабу. Результат остаётся на карте.
	mapData.territories.forEach(territory => {
			var element = document.getElementById('t_'+territory.id+'_plg');
			// Старую границу заменяем, чтобы одно нажатие не вызвало обработку двух разных карт.
			if (element) {element.parentNode.removeChild(element);}

			// Новый контур повторяет масштабированные вершины участка и получает его номер.
			const polygon = document.createElementNS("http://www.w3.org/2000/svg", "polygon");

			// Устанавливаем атрибуты для полигона
			polygon.setAttribute("id", 't_'+territory.id + '_plg');
			polygon.setAttribute("points", scalePolygonPoints(territory.border, scale)); // Координаты точек
			polygon.setAttribute("fill", "rgba(0, 0, 0, 0)"); // Прозрачная заливка
			polygon.setAttribute("stroke", "rgba(0, 0, 0, 0)"); // Прозрачный контур
			polygon.setAttribute("stroke-width", "10"); // Толщина контура
			// Нажатие передаёт в игровую логику номер выбранной земли. Дальнейшее действие зависит от фазы.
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
    // На каждой территории заново создаём фишку бандитов с начальным цветом. Возвращать значение из обхода не нужно.
    mapData.territories.forEach(territory => {
        var element = document.getElementById('t_'+territory.id+'_bandit');
        // Фишки создаём до получения владельцев. Временный нейтральный цвет позднее сменится цветом игрока.
        if (element) {element.parentNode.removeChild(element);}
        // Умножаем обе координаты и размер фишки на масштаб карты. Дополнительно увеличиваем размер на 20 процентов.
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


    // Когда геометрия готова, запрашиваем актуальные войска и хозяев для открытой комнаты.
    let activeRoom = JSON.parse(localStorage.getItem("activeRoom"));
    askRoomState(activeRoom.id);
    showGameScreen()
};

// При щелчке по контуру передаёт номер территории в игровую логику. Значение не возвращает.
function polygonClick(terrID){ territoryOnClick(terrID);}

// Для окраски карты разбирает шестнадцатеричную запись цвета и возвращает красную, зелёную и синюю части либо
// null.
function hexToRgb(hex) {
  // Для раскраски фигур разделяем цвет игрока на красную, зелёную и синюю части.
  var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  // Если строка подошла, возвращаем три числовые части цвета. В каждой паре цифр используем основание 16, поэтому
  // FF означает 255.
  return result ? {
    r: parseInt(result[1], 16),
    g: parseInt(result[2], 16),
    b: parseInt(result[3], 16)
  // Если строка не похожа на цвет из шести цифр, вместо трёх цветовых частей возвращаем null.
  } : null;
}

// По новому состоянию комнаты перекрашивает владения и расставляет фишки игроков и полиции. Значение не
// возвращает.
export function drawRoomState(territoriesState, playersState) {
    // Здесь вы можете обновить интерфейс игры на основе состояния комнаты
    //console.log("Updating game interface with room state:");
    //console.log(RoomState);


    //let playersState = RoomState.playerState;
    //let territoriesState = RoomState.territoriesState;


    // Полиция и свободная земля не имеют личного цвета игрока, для них предусмотрены отдельные обозначения.
    let policeColor={r:0,g:0,b:0}
    let noOneColor={r:250,g:250,b:250}
    // update Territories
    // Для каждой территории обновляем цвет и число на фишке бандитов по её владельцу. Изменения видны на карте.
    territoriesState.forEach(territory => {
        //update Banditcolor and Bandit count
        // // territory.owner: 0=nobody, -1=police 15, -2= police 30
        // Участок может ещё не иметь фишки на этой версии карты. Тогда пропускаем только его.
        const banditToken = banditTokens.get(Number(territory.id));
        if (!banditToken) return;
        banditToken.style.display = "";
        // Полицейский участок и департамент различаются размером охраны. Если число отсутствует или равно нулю, здесь
        // показывается 15 или 30.
        if (Number(territory.owner) === -1) {
            updateTerritory(territory.id, policeColor, Number(territory.bandits) || 15);
        } else if (Number(territory.owner) === -2){
            updateTerritory(territory.id, policeColor, Number(territory.bandits) || 30);
        // На свободном месте не рисуем чужой гарнизон с прошлого хода.
        } else if (Number(territory.owner) === 0){
            updateTerritory(territory.id,noOneColor,"-");
            banditToken.style.display = "none";
        }else {
        // В owner ищем игрока, чей номер совпал с номером владельца этой территории. По нему выберем цвет фишки.
        const owner = playersState.find(p => Number(p.id) === Number(territory.owner));
        // По цвету игрока можно связать фишку с именем в таблице очков.
        let ownerColor = hexToRgb(owner?.color ?? "#777777");
        updateTerritory(territory.id,ownerColor,territory.bandits);
        }
    });

    // Police generals are fixed black leaders stationed on police territories.
    // Собираем только оставшиеся полицейские владения, чтобы убрать генералов с уже захваченных участков.
    const activePoliceTerritories = new Set(territoriesState
        .filter(territory => (Number(territory.owner) === -1 || Number(territory.owner) === -2)
        )
        .map(territory => Number(territory.id)));
    // При обходе территорий ставим или удаляем значок полицейского генерала. Значение не возвращаем.
    territoriesState.forEach(territory => {
        // Полицейский генерал привязан к участку. При смене хозяина старая фишка больше не нужна.
        const tokenID = `t_${territory.id}_police_general`;
        if (!activePoliceTerritories.has(Number(territory.id))) {
            document.getElementById(tokenID)?.remove();
            return;
        }
        // Для полиции берём позицию командира из описания земли, создавая фигуру лишь при первом показе.
        const position = activeMapData?.territories.find(item => Number(item.id) === Number(territory.id))?.generals;
        if (!position) return;
        let token = document.getElementById(tokenID);
        if (!token) token = createGeneralToken(`police_${territory.id}`, { r: 0, g: 0, b: 0 }, markerSize * scale, "station", { police: true });
        token.id = tokenID;
        // Переводим координаты генерала из единиц исходной карты в экранные и сдвигаем фишку в эту точку.
        token.setAttribute("transform", `translate(${position[0] * scale} ${position[1] * scale})`);
        token.style.display = "";
    });
    // Для каждого игрока обновляем цвета его босса и генералов. Изменения остаются на рисунке.
    playersState.forEach(player => {
        // При смене цвета в настройках обновляем фигуры уже на карте.
        const color = hexToRgb(player.color ?? "#777777");
        if (!color) return;
        // В boss ищем фишку босса по номеру игрока, чтобы перекрасить её вместе с остальным отрядом.
        const boss = document.getElementById(`p_${player.id}_boss`);
        if (boss) boss.querySelector("polygon")?.setAttribute("fill", `rgb(${color.r},${color.g},${color.b})`);
        // Для каждого найденного контура генерала устанавливаем заливку цвета владельца. Отдельного результата нет.
        document.querySelectorAll(`[id^="p_${player.id}_general_"] polygon`).forEach(shape => {
            shape.setAttribute("fill", `rgb(${color.r},${color.g},${color.b})`);
        });
    });

    //console.log(playersState);
    //update BossTocken and General Tocken
    // Номер игрока не равен номеру места в тюрьме. Порядок партии связывает каждого с его ячейкой.
    const playerOrder = activeGameState?.gameSettings?.playerOrder ?? [];
    // playerSlotById — соответствие номера игрока его месту.
    const playerSlotById = new Map(playerOrder.map((id, index) => [Number(id), index]));
    // Для каждого игрока ищем его место в тюрьме и расставляем командиров с учётом ареста. Возвращать значение не
    // нужно.
    playersState.forEach((player, playerIndex) => {
        const playerSlot = playerSlotById.get(Number(player.id)) ?? playerIndex;
        const slot = activeMapData?.prison?.slots?.[playerSlot];
        // По списку арестов определяем, кого показывать за решёткой вместо обычной позиции.
        const prisoners = Array.isArray(player.prisoners) ? player.prisoners : [];
        // jailedGeneralIds — генералы, которых нужно учесть в тюрьме.
        const jailedGeneralIds = new Set(prisoners.flatMap(batch => batch.generalIds ?? []).map(String));
        const bossInPrison = Boolean(player.boss?.inPrison || prisoners.some(batch => batch.boss));
        // Босс в тюрьме должен занимать своё место даже при отсутствии позиции на земле.
        const bossTokenID = `p_${player.id}_boss`;
        if (bossInPrison && slot?.boss) {
            if (!document.getElementById(bossTokenID)) createBossToken(player.id, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, markerSize*scale);
            // Помещаем фишку босса в рассчитанную точку с учётом масштаба карты.
            document.getElementById(bossTokenID)?.setAttribute("transform", `translate(${slot.boss[0]*scale} ${slot.boss[1]*scale})`);
        // Для свободного босса берём координаты именно той территории, которая записана в карточке владельца.
        } else if (player.boss?.pos !== null && player.boss?.pos !== undefined) {
            if (!document.getElementById(bossTokenID)) createBossToken(player.id, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, markerSize*scale);
            const bossPosition = activeMapData.territories.find(ter => Number(ter.id) === Number(player.boss.pos))?.boss;
            const bossToken = document.getElementById(bossTokenID);
            // Если есть координаты и фишка босса, сдвигаем фишку к ним, умножив обе координаты на масштаб.
            if (bossPosition && bossToken) bossToken.setAttribute("transform",`translate(${bossPosition[0]*scale} ${bossPosition[1]*scale})`);
        // Если босс нигде не стоит, прежнюю фигуру нужно скрыть.
        } else {
            document.getElementById(bossTokenID)?.remove();
        }

        //console.log(activeMapData);

        // Несколько заключённых генералов одного игрока занимают разные места внутри его ячейки.
        const generals = Array.isArray(player.generals) ? player.generals : [];
        // jailedGeneralIndex — генералы, которых нужно учесть в тюрьме.
        let jailedGeneralIndex = 0;
        // Для каждого генерала по его номеру в списке находим фишку и ставим её на карту или в тюрьму. Значение не
        // возвращаем.
        generals.forEach((general, index) => {
            //console.log ("Player ",player.id," general ",index, "on ",generalPos);
            // Номер в списке помогает найти изображение, а постоянный номер самой фигуры нужен для сверки с арестами.
            let generalPos = general.pos;
            const id = `p_${player.id}_general_${index + 1}`;
            let token = document.getElementById(id);
            if (!token) token = createGeneralToken(player.id, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, markerSize*scale, index + 1);
            // Для арестованного сначала ищем место в тюрьме, для свободного координаты на поле.
            const isJailed = Boolean(general.inPrison || jailedGeneralIds.has(String(general.id)));
            // prisonPosition — место тюрьмы на рисунке карты.
            const prisonPosition = isJailed ? slot?.generals?.[jailedGeneralIndex++] : null;
            // position — место фигуры или позиция элемента.
            const position = prisonPosition ?? activeMapData.territories.find(ter => Number(ter.id) === Number(generalPos))?.generals;
            // Ставим фигуру только при известных координатах, иначе она останется видна в старом гарнизоне.
            if (position) {
                // Сдвигаем фишку в позицию генерала. Обе координаты умножаем на масштаб.
                token.setAttribute("transform", `translate(${position[0]*scale} ${position[1]*scale})`);
                token.style.display = "";
            } else {
                token.style.display = "none";
            }

        });

        // После обновления списка просматриваем все фишки генералов игрока и убираем лишние. Возвращать значение не
        // нужно.
        document.querySelectorAll(`[id^="p_${player.id}_general_"]`).forEach(token => {
            // Когда генералов стало меньше, удаляем лишние прежние изображения.
            const generalID = Number(token.id.split("_").pop());
            if (generalID > generals.length) token.remove();
        });
    });

    drawPrisonMarkers(playersState);
    orderUnitLayers(playersState);

}

// После изменения арестов показывает заключённых в отведённых для них местах на карте. Значение не возвращает.
function drawPrisonMarkers(playersState = []) {
    // Фишки тюрьмы должны перемещаться и масштабироваться вместе с картой.
    const svg = document.getElementById("polygonSvg");
    // prison — место тюрьмы на рисунке карты.
    const prison = activeMapData?.prison;
    if (!svg) return;
    // Отдельный слой позволяет обновить заключённых без пересоздания всех обычных гарнизонов.
    let layer = document.getElementById("prisonBanditTokens");
    if (!layer) {
        layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
        layer.id = "prisonBanditTokens";
        svg.appendChild(layer);
    }
    layer.replaceChildren();

    // Место в тюрьме определяется очередью, поэтому игроку с большим личным номером не требуется отдельная
    // дальняя ячейка.
    const playerOrder = activeGameState?.gameSettings?.playerOrder ?? [];
    const playerSlotById = new Map(playerOrder.map((id, index) => [Number(id), index]));
    // Для каждого игрока рисуем число арестованных бандитов на его месте в тюрьме. Изменения остаются на карте.
    playersState.forEach((player, playerIndex) => {
        const playerSlot = playerSlotById.get(Number(player.id)) ?? playerIndex;
        const slot = prison?.slots?.[playerSlot];
        // Без позиции или без заключённых пустой кружок на карте только мешал бы.
        if (!slot?.bandits) return;
        // В count накапливаем число арестованных бандитов этого игрока. Для каждой группы возвращаем прежнюю сумму плюс
        // количество в группе.
        const count = (player.prisoners ?? []).reduce((sum, batch) => sum + (Number(batch.bandits) || 0), 0);
        if (!count) return;

        // Суммарное число задержанных бандитов показываем одной фишкой владельца.
        const tokenId = `t_prison_${player.id}_bandit`;
        let token = document.getElementById(tokenId);
        if (!token) {
            createBanditToken(`prison_${player.id}`, slot.bandits[0]*scale, slot.bandits[1]*scale, markerSize*scale*1.2);
            token = document.getElementById(tokenId);
        }
        // Если на схеме нет нужного места, оставляем остальные ячейки нетронутыми.
        if (!token) return;
        // Ставим фишку заключённых бандитов в отведённую ячейку с учётом масштаба.
        token.setAttribute("transform", `translate(${slot.bandits[0]*scale} ${slot.bandits[1]*scale})`);
        updateTerritory(`prison_${player.id}`, hexToRgb(player.color) ?? {r: 120, g: 120, b: 120}, count);
        token.style.display = "";
        layer.appendChild(token);
    });
}

// После отрисовки меняет порядок фигур в SVG, от которого зависит, какая фигура будет сверху. Значение не
// возвращает.
function orderUnitLayers(playersState = []) {
    // В векторном слое позже добавленные элементы видны поверх предыдущих. Порядок важен при пересечении фишек.
    const svg = document.getElementById("polygonSvg");
    if (!svg) return;
    // Later SVG siblings paint on top: bosses, generals, then prison bandit counters.
    // Для каждого игрока переносим его босса в конец слоя, чтобы фишка рисовалась поверх предыдущих. Отдельного
    // результата нет.
    playersState.forEach(player => {
        // В boss ищем фишку босса этого игрока. Её нужно поднять над нарисованными ранее элементами.
        const boss = document.getElementById(`p_${player.id}_boss`);
        // Поднимаем фигуры над фоном, чтобы их не закрыли цветные границы территорий.
        if (boss) svg.appendChild(boss);
    });
    // Затем для каждого игрока поднимаем его генералов выше боссов. Результат виден в порядке рисунков.
    playersState.forEach(player => {
        document.querySelectorAll(`[id^="p_${player.id}_general_"]`).forEach(token => svg.appendChild(token));
    });
    document.querySelectorAll('[id$="_police_general"]').forEach(token => svg.appendChild(token));
    // Метки заключённых должны оставаться видны поверх слоя участков.
    const banditLayer = document.getElementById("prisonBanditTokens");
    if (banditLayer) svg.appendChild(banditLayer);
}




// При смене игрока или его владений пересчитывает силы, монополии и ожидаемый доход для панели босса. Значение
// не возвращает.
export function updateBossPanel(PlayerInfo){
    // Без карточки игрока не подставляем чужие или нулевые значения на его панель.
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
    // Баланс даёт сумму денег, карта показывает нынешние владения, а правила комнаты задают ставки дохода и
    // зарплат.
    const balance = PlayerInfo.balance && !Array.isArray(PlayerInfo.balance) ? PlayerInfo.balance : {};
    // ownedTerritories — владения рассматриваемого игрока.
    const ownedTerritories = activeGameState?.territoriesState?.filter(territory => Number(territory.owner) === Number(PlayerInfo.id)) ?? [];
    // prices — ставки доходов и расходов по правилам комнаты.
    const prices = activeGameState?.gameSettings?.prices ?? {};
    // По каждому району считаем и всю землю, и долю игрока. Для надбавки нужно владеть районом целиком.
    const regions = new Map();
    for (const territory of activeGameState?.territoriesState ?? []) {
        // В group получаем счётчики района. Если встретили район впервые, начинаем общее число территорий и число своих
        // с нуля.
        const group = regions.get(territory.region) ?? { total: 0, owned: 0 };
        group.total += 1;
        if (Number(territory.owner) === Number(PlayerInfo.id)) group.owned += 1;
        regions.set(territory.region, group);
    }
    // Доход зависит от числа владений и полных районов. Расходы зависят от численности армии.
    const calculatedMonopoly = [...regions.values()].filter(group => group.total > 0 && group.owned === group.total).length;
    const playerTerritories = ownedTerritories.length;
    // Арестованные бандиты тоже участвуют в расчёте содержания.
    const playerBandits = ownedTerritories.reduce((sum, territory) => sum + (Number(territory.bandits) || 0), 0)
        + (PlayerInfo.prisoners ?? []).reduce((sum, batch) => sum + (Number(batch.bandits) || 0), 0);
    const playerGenerals = PlayerInfo.generals?.length ?? 0;
    // Пока люди ещё расставляются, прогноз по уже выставленным фигурам занижал бы будущие расходы.
    const setup = activeGameState?.gameState?.setup;
    const setupInProgress = Boolean(setup && setup.stage !== "complete");
    // В прогнозе учитываем как минимум весь стартовый запас и одного генерала, даже если его ещё не поставили.
    const forecastBandits = setupInProgress
        ? Math.max(playerBandits, Math.max(0, Number(setup.initialBandits) || 0))
        : playerBandits;
    // forecastGenerals — ожидаемое количество бойцов для прогноза расходов.
    const forecastGenerals = setupInProgress ? Math.max(playerGenerals, 1) : playerGenerals;
    // Постоянный доход прибавляется независимо от числа подконтрольных районов.
    const playerMonopoly = calculatedMonopoly;
    // legalIncome — постоянная часть дохода за ход.
    const legalIncome = Number(balance.legalIncome ?? 200);
    // К доходу от земли и монополий прибавляем остальные статьи с их знаками. Отрицательные ставки уменьшают
    // прогноз.
    const playerMoneyNextMove = (
        // Умножаем число владений на доход от одной территории. Если ставки нет, берём ноль.
        playerTerritories * (Number(prices.territoriesPrice) || 0)
        // Прибавляем доход за каждый район, который целиком принадлежит игроку.
        + playerMonopoly * (Number(prices.monopolyPrice) || 0)
        // Прибавляем постоянную часть дохода за ход.
        + legalIncome
        // Учитываем ожидаемое число бандитов и их ставку со знаком расхода.
        + forecastBandits * (Number(prices.banditsPrice) || 0)
        // Учитываем содержание всех ожидаемых генералов тем же способом.
        + forecastGenerals * (Number(prices.generalsPrice) || 0)
    );
    // Текущий кошелёк показываем отдельно. Прогноз следующего хода ещё нельзя потратить на наём.
    const playerMoney = Number(balance.playerMoney ?? PlayerInfo.money ?? 0);
    // Обновляем баланс для панели. Сохраняем прежние поля и заменяем суммы и численность свежими расчётами.
    PlayerInfo.balance = {
        ...balance,
        playerMoney,
        playerMoneyNextMove,
        playerTerritories,
        playerMonopoly,
        playerBandits,
        playerGenerals
    };

    // Знак рядом с прогнозом показывает, будет ли армия приносить прибыль или тратить запас денег.
    let nextMoveSign;
    if (playerMoneyNextMove>0) {nextMoveSign='+'}else {nextMoveSign=''}
    ///nextMoveSign ="";
    // Форматируем текущую сумму и её ожидаемое изменение одинаково, чтобы их было проще сравнить.
    let money = playerMoney.toString();
    money = money.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    //console.log(money)
    let nextMoveMoney=playerMoneyNextMove.toString();
    nextMoveMoney=nextMoveMoney.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

    // На личной панели соединяем сведения о деньгах, армии и владениях одного выбранного игрока.
    let bossPanel = document.getElementById('BossPanel');
    // В левой части панели показываем имя, жизни босса, баланс и прогноз на следующий ход. К суммам дописываем три
    // нуля, так как они заданы в тысячах.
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

// При обновлении показателей заполняет панель состояния данными выбранного игрока. Значение не возвращает.
function renderGameStatus(player, stats) {
    // Для общего статуса нужны обе панели. Если страница ещё строится, дождёмся следующего обновления.
    const playerContent = document.getElementById("statusPlayerContent");
    const policeContent = document.getElementById("statusPoliceContent");
    if (!playerContent || !policeContent) return;
    // В target для панели состояния берём нужное для победы число очков. Дробную часть убираем, минимум одно очко,
    // по умолчанию десять.
    const target = Math.max(1, Math.floor(Number(activeGameState?.gameSettings?.gloryToWin) || 10));
    // На панели показываем накопленную славу игрока вместе с его ресурсами.
    const glory = Math.max(0, Number(player.gloryPoints) || 0);
    // Наполняем вкладку игрока. Сверху его имя, ниже числа владений, полных районов, бандитов и генералов. Текущую
    // славу показываем рядом с порогом победы.
    playerContent.innerHTML = `
        <h2>${player.name ?? `Игрок ${player.id}`}</h2>
        <div class="statusGrid">
            <div><span>Территории</span><strong>${stats.playerTerritories}</strong></div>
            <div><span>Монополии</span><strong>${stats.playerMonopoly}</strong></div>
            <div><span>Бандиты</span><strong>${stats.playerBandits}</strong></div>
            <div><span>Генералы</span><strong>${stats.playerGenerals}</strong></div>
            <div class="statusWide"><span>Очки славы</span><strong>${glory} / ${target}</strong></div>
        </div>`;

    // Текущая карта даёт число объектов полиции, а настройки определяют предел поражения.
    const gameState = activeGameState?.gameState ?? {};
    const settings = activeGameState?.gameSettings ?? {};
    const territories = activeGameState?.territoriesState ?? [];
    // Полицейский участок и департамент занимают по одной позиции при проверке поражения.
    const policeCount = territories.filter(item => Number(item.owner) === -1 || Number(item.owner) === -2).length;
    // playerCount — число игроков, участвующих в расчёте.
    const playerCount = Math.max(1, Math.floor(Number(settings.initialPlayerCount)
        || new Set((settings.playerOrder ?? []).map(Number)).size || (activeGameState?.playersState?.length ?? 1)));
    // Ручной предел имеет приоритет. Автоматический зависит от числа участников на старте.
    const configuredDefeatLimit = Number(settings.policeDefeatLimit);
    // defeatLimit — предел числа объектов полиции для общего поражения.
    const defeatLimit = settings.policeDefeatLimitMode === "manual" && Number.isFinite(configuredDefeatLimit)
        // В ручном режиме используем выбранный целый предел, минимум один. В автоматическом для трёх игроков получим 3 ×
        // 3 − 1 = 8 объектов.
        ? Math.max(1, Math.floor(configuredDefeatLimit)) : (3 * playerCount) - 1;
    // Напряжение показывает близость следующей облавы. Для поражения отдельно считаем занятые полицией земли.
    const raidThreshold = Math.max(1, Number(settings.policeRaid) || 5);
    const currentLevel = Math.max(0, Number(gameState.policeLevel) || 0);
    // До рейда осталось столько пунктов, сколько не хватает от текущего напряжения до порога. Минимальный ответ —
    // ноль.
    const remaining = Math.max(0, raidThreshold - currentLevel);
    // Вкладка полиции показывает напряжение и число её владений. Из предела поражения вычитаем уже занятые
    // территории, но никогда не показываем остаток меньше нуля.
    policeContent.innerHTML = `
        <h2>Полиция</h2>
        <div class="statusGrid">
            <div><span>Уровень полиции</span><strong>${currentLevel} / ${raidThreshold}</strong></div>
            <div><span>До рейда</span><strong>${remaining} ${remaining === 1 ? "пункт" : remaining >= 2 && remaining <= 4 ? "пункта" : "пунктов"}</strong></div>
            <div class="statusWide"><span>Территории полиции</span><strong>${policeCount}</strong></div>
            <div class="statusWide"><span>Поражение при ${defeatLimit} территориях · осталось занять</span><strong>${Math.max(0, defeatLimit - policeCount)}</strong></div>
        </div>`;
}

// По итогам партии один раз показывает окно победы или поражения. Значение не возвращает.
function showGloryVictory(result) {
    // При начале новой партии убираем старый итог, чтобы прошлый победитель не перекрывал новую карту.
    if (!result) {
        lastShownGloryWinner = null;
        document.getElementById("gloryVictoryOverlay")?.remove();
        document.getElementById("gloryVictoryWindow")?.remove();
        return;
    }
    // Один и тот же итог может прийти вместе с разными обновлениями. Для показа учитываем и комнату, и вид
    // победы.
    const winner = result.winner ?? result;
    const resultType = result.type ?? (winner?.playerID ? "glory_threshold" : "");
    const winnerKey = `${activeGameState?.roomID ?? "room"}:${resultType}:${winner?.playerID ?? "none"}`;
    // Если окно уже показывали, новое сообщение о счёте не открывает его второй раз.
    if (lastShownGloryWinner === winnerKey) return;
    lastShownGloryWinner = winnerKey;
    document.getElementById("gloryVictoryOverlay")?.remove();
    document.getElementById("gloryVictoryWindow")?.remove();
    // Отделяем итог от игрового поля, чтобы нажатие на сообщение не выбрало участок под ним.
    const overlay = document.createElement("div");
    overlay.id = "gloryVictoryOverlay";
    overlay.className = "modal-overlay gloryVictoryOverlay";
    const modal = document.createElement("section");
    modal.id = "gloryVictoryWindow";
    modal.className = "modalWindow gloryVictoryWindow";
    // Создаём заголовок окончания партии, место для результата и кнопку закрытия, затем заполним текст исхода.
    modal.innerHTML = `<h2>Игра окончена</h2><p id="gloryVictoryMessage"></p><button type="button">Закрыть</button>`;
    // Текст объясняет, чем закончилась партия. Это может быть усиление полиции, исчезновение последнего её
    // объекта или достижение цели по славе.
    let message;
    if (resultType === "police_overrun") {
        message = `Поражение: полиции стало ${result.policeCount} при пороге ${result.policeLimit}.`;
    } else if (resultType === "police_eliminated") {
        message = `${winner.playerName ?? `Игрок ${winner.playerID}`} победил: полиция уничтожена. У него ${winner.gloryPoints} Очков Славы.`;
    } else {
        message = `${winner.playerName ?? `Игрок ${winner.playerID}`} набрал ${winner.gloryPoints} Очков Славы и достиг порога победы ${winner.target ?? 10}.`;
    }
    modal.querySelector("#gloryVictoryMessage").textContent = message;
    // По нажатию закрытия убирает окно результата партии и его фон. Значение не возвращает.
    const close = () => { overlay.remove(); modal.remove(); };
    // Закрытие результата возвращает обзор карты, но не возобновляет ходы.
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("button").addEventListener("click", close);
    document.body.append(overlay, modal);
}


// При изменении хода обновляет текст состояния с учётом игрока, фазы и незавершённых действий. Значение не
// возвращает.
export function updateGameStatusText(playerText) {
    // Подпись хода и доступность кнопки «Далее» должны относиться к одному и тому же игроку.
    const gameStatusText = document.getElementById("GameStatus-text");
    const nextButton = document.getElementById("next-btn");
    const gameState = activeGameState?.gameState;
    const players = activeGameState?.playersState ?? [];
    // Сначала ищем ходящего по личному номеру. Если это позиция в очереди, узнаём по ней владельца.
    const rawActivePlayerID = Number(gameState?.activePlayer);
    let activePlayer = players.find(item => Number(item.id) === rawActivePlayerID);
    if (!activePlayer) {
        // order — последовательность для определения очереди.
        const order = activeGameState?.gameSettings?.playerOrder ?? [];
        if (Number.isInteger(rawActivePlayerID) && rawActivePlayerID >= 1 && rawActivePlayerID <= order.length) {
            activePlayer = players.find(item => Number(item.id) === Number(order[rawActivePlayerID - 1]));
        }
    }
    // На общем устройстве выбранный профиль может не совпадать с тем, кому пора ходить.
    const localPlayerIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    const selectedPlayerID = Number(JSON.parse(localStorage.getItem("activePlayer") || "null"));
    // devicePlayer — игрок из текущей комнаты на этом устройстве.
    const devicePlayer = players.find(item => Number(item.id) === selectedPlayerID)
        ?? players.find(item => localPlayerIDs.has(Number(item.id)));
    // Отдельно показываем, чьи сведения открыты на устройстве.
    const deviceStatus = document.querySelector(".deviceTopBarStatus");
    if (deviceStatus) deviceStatus.textContent = devicePlayer ? `Игрок: ${devicePlayer.name}` : "";
    // Во время расстановки, после конца игры или без подключения ходящего пропускать фазу нельзя.
    const setupPending = Boolean(gameState?.setup && gameState.setup.stage !== "complete");
    const gameFinished = Boolean(gameState?.gameResult || gameState?.gloryWinner);
    if (nextButton) {
        nextButton.disabled = !activePlayer || !localPlayerIDs.has(Number(activePlayer.id)) || setupPending || gameFinished;
        // После завершения партии кнопка больше не ведёт к следующей фазе.
        if (gameFinished) {
            nextButton.textContent = "";
        } else {
            // В phaseOrder берём порядок из текущей комнаты. Если его нет, пользуемся списком стандартных фаз.
            const phaseOrder = activeGameState?.gameSettings?.phaseOrder ?? ["balance", "move", "attack", "police", "hire"];
            // Порядок действий задаёт комната. По нему показываем, куда приведёт нажатие «Далее».
            const phaseIndex = typeof gameState?.activePhase === "number"
                ? gameState.activePhase : phaseOrder.indexOf(gameState?.activePhase);
            const nextPhase = phaseIndex >= 0 ? phaseOrder[phaseIndex + 1] : null;
            const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём", setup: "Расстановка" };
            nextButton.textContent = !setupPending && phaseIndex === phaseOrder.length - 1
                ? "Завершить свой ход"
                : nextPhase ? `Следующая фаза: ${phaseLabels[nextPhase] ?? nextPhase}` : "Следующая фаза";
        }
    }
    // Итог партии заменяет обычное приглашение к действию. При победе полиции личного победителя может не быть.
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
    // Название фазы берём из текущего расписания, чтобы подпись совпадала с кнопкой перехода.
    const phase = typeof gameState?.activePhase === "number"
        ? activeGameState?.gameSettings?.phaseOrder?.[gameState.activePhase] : gameState?.activePhase;
    const phaseLabels = { balance: "Баланс", move: "Движение", attack: "Атака", police: "Полиция", hire: "Наём", setup: "Расстановка" };
    const phaseLabel = gameState?.activePhase !== undefined ? (phaseLabels[phase] ?? phase ?? "Ход") : "Ход";
    // До начала игры вместо обычного действия указываем, кто расставляет фигуры.
    const setupInProgress = Boolean(gameState?.setup && gameState.setup.stage !== "complete");
    const label = activePlayer
        ? `Игрок: ${activePlayer.name} · Активная фаза: ${setupInProgress ? "Расстановка" : phaseLabels[phase] ?? phase ?? "Ход"}`
        : "";
    if (gameStatusText) {
        gameStatusText.textContent = label;
        gameStatusText.style.color = activePlayer?.color || "#d8c9a6";
    }
}

// По команде администратора открывает редактор игроков, территорий и карт квестов и готовит отправку правок.
// Значение не возвращает.
export function showAdminGameEditor() {
    // Не создаём редактор, когда нет прав или ещё не получено поле, которое предстоит исправлять.
    if (!isCurrentRoomAdmin() || !activeGameState) return;
    document.getElementById("adminGameEditorOverlay")?.remove();
    // Перекрываем карту на время ввода, чтобы случайный щелчок не стал игровым приказом.
    const overlay = document.createElement("div");
    overlay.id = "adminGameEditorOverlay";
    overlay.className = "modal-overlay";
    const modal = document.createElement("section");
    modal.className = "modalWindow adminGameEditor";
    // Из состава и карты заполняем выбор игрока и территории, которую предстоит изменить.
    const players = activeGameState.playersState ?? [];
    const territories = (activeGameState.territoriesState ?? []).filter(item => Number(item.id) > 0);
    // Перед вставкой в разметку редактора возвращает текст с заменёнными служебными символами HTML.
    // Для каждого найденного символа возвращаем его замену для разметки HTML.
    const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
    // Для списка редактора возвращает разметку вариантов выбора по переданным записям.
    const options = items => items.map(item => `<option value="${esc(item.id)}">${esc(item.name ?? `Территория ${item.id}`)}</option>`).join("");
    // Администратор сможет выбрать только те фазы, которые есть в расписании этой комнаты.
    const phases = activeGameState.gameSettings?.phaseOrder ?? [];
    // Создаём поля редактора. Внутри шаблона каждый вызов map возвращает список строк option. Для владельца и
    // активного игрока берём номера и имена игроков, для фазы её название. join собирает каждый список в одну строку
    // без запятых.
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
            <label>Игрок<select id="adminQuestPlayer"><option value="">Выберите игрока</option>${options(players.filter(player => !player.eliminated))}</select></label>
            <label>Какой квест заменить<select id="adminQuestSlot"></select></label>
            <label>Замена<select id="adminQuestReplacement"><option value="random">Случайный квест</option><option value="choose">Выбрать квест</option></select></label>
            <label id="adminQuestTypeField" hidden>Квест из колоды<select id="adminQuestType"><option value="">Загружаю список…</option></select></label>
            <p>Содержание квестов администраторам не показывается.</p>
        </div>
        <p id="adminEditStatus" role="status"></p>
        <div class="adminEditActions"><button type="button" class="gameModalButton" id="adminEditSave">Применить</button><button type="button" class="gameModalButton gameModalButtonSecondary" id="adminEditClose">Закрыть</button></div>`;
    overlay.append(modal);
    document.body.append(overlay);

    // При настройке полей возвращает элемент с нужным номером внутри редактора либо null.
    const byId = id => modal.querySelector(`#${id}`);
    // Ограничиваем поиск полей самим окном. Выбранный раздел определяет, чьи данные попадут в запрос.
    const kind = byId("adminEditKind");
    const playerSelect = byId("adminEditPlayer");
    const territorySelect = byId("adminEditTerritory");
    // Удаление пока только помечаем. До подтверждения на карте остаются прежние фигуры.
    const removedGeneralIndexes = new Set();
    // Для выбора местоположения фигуры возвращает только владения выбранного игрока.
    const ownedTerritories = player => territories.filter(item => Number(item.owner) === Number(player?.id));
    // При построении поля позиции возвращает разметку со списком доступных территорий.
    const positionOptions = player => `<option value="">Выберите территорию или тюрьму</option><option value="prison">В тюрьме</option>${options(ownedTerritories(player))}`;
    // При показе или добавлении генерала создаёт строку с его настройками и возможностью менять положение. Значение
    // не возвращает.
    const appendGeneralRow = (player, index, general, isNew = false, isJailed = false) => {
        // Для каждого генерала нужна отдельная строка. Даже при одинаковом месте ареста различаем их по номеру.
        const rows = byId("adminEditGenerals");
        const row = document.createElement("div");
        const label = document.createElement("label");
        label.textContent = `Генерал ${index + 1}`;
        // В списке мест оставляем тюрьму и собственные территории игрока.
        const select = document.createElement("select");
        select.required = true;
        select.dataset.generalIndex = String(index);
        select.innerHTML = positionOptions(player);
        // Новому генералу нужна подходящая начальная позиция, а существующему оставляем его нынешнее место.
        const fallbackTerritory = ownedTerritories(player)[0]?.id ?? "prison";
        select.value = String(isNew ? fallbackTerritory : isJailed ? "prison" : general.pos ?? "");
        select.dataset.initialState = isNew ? "" : select.value;
        select.dataset.isNew = String(isNew);
        label.append(select);
        // В remove создаём кнопку, которая будет убирать эту строку генерала из редактора.
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Удалить генерала";
        // При нажатии удаления отмечаем прежнего генерала для удаления и убираем его строку из формы. Возвращать
        // значение не нужно.
        remove.addEventListener("click", () => {
            // Отменить добавление новой строки можно сразу. Для прежней фигуры запоминаем, кого удалить при сохранении.
            if (!isNew) removedGeneralIndexes.add(index);
            row.remove();
            if (!rows.querySelector("select[data-general-index]")) rows.textContent = "У игрока нет генералов в списке.";
        });
        row.append(label, remove);
        if (!rows.querySelector("select[data-general-index]")) rows.replaceChildren(row);
        else rows.append(row);
    };
    // При выборе игрока подставляет его текущие данные в поля редактора. Значение не возвращает.
    const showPlayer = () => {
        removedGeneralIndexes.clear();
        // При смене владельца заполняем форму заново. По арестам проверяем, где должны быть показаны командиры.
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
        // Перестраиваем список, чтобы правки другого игрока не остались у только что выбранного.
        const generalRows = byId("adminEditGenerals");
        generalRows.replaceChildren();
        for (const [index, general] of (player?.generals ?? []).entries()) {
            appendGeneralRow(player, index, general, false, Boolean(general.inPrison || jailedGeneralIds.has(String(general.id))));
        }
        if (!(player?.generals ?? []).length) generalRows.textContent = "У игрока нет генералов.";
    };
    // После выбора территории показывает в форме её владельца и численность. Значение не возвращает.
    const showTerritory = () => {
        // При смене участка показываем его нынешнего хозяина и численность гарнизона.
        const territory = territories.find(item => Number(item.id) === Number(territorySelect.value));
        byId("adminEditOwner").value = territory?.owner ?? 0;
        byId("adminEditBandits").value = Number(territory?.bandits) || 0;
        byId("adminEditActiveBandits").value = Number(territory?.activeBandits) || 0;
        byId("adminEditRegion").value = Number(territory?.region) || 1;
    };
    // При смене предмета правки показывает соответствующую часть формы. Значение не возвращает.
    const showKind = () => {
        // Открываем только поля выбранного вида правки. Скрытые разделы не должны мешать вводу.
        const selected = kind.value;
        byId("adminEditPlayerFields").hidden = selected !== "player";
        byId("adminEditTerritoryFields").hidden = selected !== "territory";
        byId("adminEditGameFields").hidden = selected !== "game";
        byId("adminEditQuestFields").hidden = selected !== "quest";
        modal.querySelector(".adminEditPlayerField").hidden = selected !== "player";
        modal.querySelector(".adminEditTerritoryField").hidden = selected !== "territory";
    };
    // При выборе владельца квестов заполняет список мест под его карты. Значение не возвращает.
    const fillQuestSlots = () => {
        const slot = byId("adminQuestSlot");
        slot.disabled = !byId("adminQuestPlayer").value;
        // Размер руки зависит от настроек. Предлагаем только существующие места для замены карт.
        const size = Number(activeGameState.gameSettings?.questHandSize) || 3;
        // Для каждого места в руке создаём вариант списка квестов. Функция получает индекс с нуля и возвращает строку
        // HTML для выбора места.
        slot.innerHTML = '<option value="">Выберите номер</option>' +
            Array.from({ length: size }, (_, index) => `<option value="${index + 1}">Квест №${index + 1}</option>`).join("");
    };
    byId("adminEditPolice").value = Number(activeGameState.gameState?.policeLevel) || 0;
    // Для каждого квеста из открытого справочника возвращаем вариант с его номером и текстом для ручной замены.
    byId("adminQuestType").innerHTML = (activeGameState.adminQuestCatalog ?? []).map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("") || "<option value=\"\">Нет доступных квестов</option>";
    // Сервер может хранить позицию в расписании, а в форме нужно выбрать понятное название фазы.
    const activePhase = typeof activeGameState.gameState?.activePhase === "number"
        ? phases[activeGameState.gameState.activePhase] : activeGameState.gameState?.activePhase;
    byId("adminEditPhase").value = activePhase ?? phases[0] ?? "";
    // Для выбора ходящего преобразуем позицию в очереди в личный номер.
    const activeIndex = Number(activeGameState.gameState?.activePlayer);
    const activePlayerID = Number.isInteger(activeIndex) && activeIndex >= 1
        ? activeGameState.gameSettings?.playerOrder?.[activeIndex - 1] ?? activeIndex : activeIndex;
    byId("adminEditActivePlayer").value = activePlayerID ?? players[0]?.id ?? "";
    byId("adminEditTurn").value = Number(activeGameState.gameState?.turnNumber) || 1;
    showPlayer(); showTerritory(); showKind(); fillQuestSlots();
    playerSelect.addEventListener("change", showPlayer);
    byId("adminQuestPlayer").addEventListener("change", fillQuestSlots);
    // Когда пришёл ответ о замене квеста, обновляет окно редактора согласно результату. Значение не возвращает.
    const onAdminQuestResult = event => {
        // Ответ о замене карты показываем в самом редакторе.
        const result = event.detail;
        const target = players.find(player => Number(player.id) === Number(result.targetPlayerID));
        byId("adminEditStatus").textContent = result.ok && target
            ? `${target.name} — квест №${result.slot} заменён.`
            : result.text ?? (result.ok ? "Квест заменён." : "Не удалось заменить квест.");
    };
    window.addEventListener("admin-quest-result", onAdminQuestResult);
    byId("adminEditAddGeneral").addEventListener("click", () => {
        // У новой строки должен быть свободный номер, даже если часть прежних генералов отмечена к удалению.
        const player = players.find(item => Number(item.id) === Number(playerSelect.value));
        const rows = [...byId("adminEditGenerals").querySelectorAll("select[data-general-index]")];
        const nextIndex = Math.max((player?.generals ?? []).length - 1, ...rows.map(row => Number(row.dataset.generalIndex))) + 1;
        appendGeneralRow(player, nextIndex, {}, true);
    });
    // Переключение разделов и участков обновляет форму без отправки изменений.
    territorySelect.addEventListener("change", showTerritory);
    kind.addEventListener("change", showKind);
    // При смене режима замены показываем выбор квеста только для ручного режима. Возвращать значение не нужно.
    byId("adminQuestReplacement").addEventListener("change", event => {
        byId("adminQuestTypeField").hidden = event.currentTarget.value !== "choose";
    });
    byId("adminEditClose").addEventListener("click", () => { window.removeEventListener("admin-quest-result", onAdminQuestResult); overlay.remove(); });
    // При нажатии сохранения собираем правки формы и отправляем их на сервер для проверки. Ответ придёт отдельно.
    byId("adminEditSave").addEventListener("click", () => {
        // В пустой объект fields соберём только те свойства, которые относятся к выбранному разделу редактора.
        const fields = {};
        // Для правки игрока и участка нужны разные номера. Пустое значение означает, что объект не выбран.
        let playerID = null, territoryID = null;
        // Для замены задания различаем случайную карту и заданный администратором вид.
        if (kind.value === "quest") {
            const targetID = byId("adminQuestPlayer").value;
            const slot = byId("adminQuestSlot").value;
            if (!targetID || !slot) {
                byId("adminEditStatus").textContent = targetID ? "Выберите номер квеста." : "Выберите игрока.";
                return;
            }
            const replacement = byId("adminQuestReplacement").value;
            const questId = replacement === "choose" ? byId("adminQuestType").value : null;
            if (replacement === "choose" && !questId) { byId("adminEditStatus").textContent = "Выберите квест из колоды."; return; }
            byId("adminEditStatus").textContent = "Отправляю замену…";
            // Карты меняются отдельной командой, потому что она затрагивает также остаток колоды.
            if (!adminReplaceQuest(Number(targetID), Number(slot), questId)) byId("adminEditStatus").textContent = "Нет соединения с сервером.";
            else byId("adminEditStatus").textContent = "Замена отправлена серверу.";
            return;
        // Проверяем допустимость места и жизней босса до отправки всей формы игрока.
        } else if (kind.value === "player") {
            playerID = Number(playerSelect.value);
            const bossSelect = byId("adminEditBoss");
            const bossLife = byId("adminEditBossLife");
            if (!bossSelect.checkValidity()) { bossSelect.reportValidity(); return; }
            if (!bossLife.checkValidity()) { bossLife.reportValidity(); return; }
            fields.playerMoney = Number(byId("adminEditMoney").value);
            fields.gloryPoints = Number(byId("adminEditGlory").value);
            fields.bossLife = Number(bossLife.value);
            // Изменённое положение босса и места генералов проверяем отдельно. Нельзя принять одну недопустимую строку
            // вместе с остальными.
            if (bossSelect.value !== bossSelect.dataset.initialState) fields.bossState = bossSelect.value;
            const generalSelects = [...byId("adminEditGenerals").querySelectorAll("select[data-general-index]")];
            for (const select of generalSelects) {
                if (!select.checkValidity()) { select.reportValidity(); return; }
            }
            // У новых генералов ещё нет места в серверном списке. Распределяем им номера после существующих.
            const player = players.find(item => Number(item.id) === playerID);
            let nextGeneralIndex = (player?.generals ?? []).length;
            fields.generalStates = generalSelects
                .filter(select => select.dataset.isNew === "true" || select.value !== select.dataset.initialState).map(select => {
                // В value читаем выбранную позицию генерала для отправки правки.
                const value = select.value;
                const isNew = select.dataset.isNew === "true";
                return { index: isNew ? nextGeneralIndex++ : Number(select.dataset.generalIndex), isNew, status: value === "prison" ? "prison" : "territory", territoryID: value };
            });
            // Удаляемых указываем отдельно, чтобы старые номера ещё совпадали с серверными.
            for (const index of removedGeneralIndexes) fields.generalStates.push({ index, status: "remove" });
            // При ручной правке общего числа заключённых нужно сохранить сведения о разных арестах.
            const existing = (player?.prisoners ?? []).reduce((sum, item) => sum + (Number(item.bandits) || 0), 0);
            // wanted — требуемое значение при поиске.
            const wanted = Number(byId("adminEditPrisoners").value) || 0;
            fields.prisoners = structuredClone(player?.prisoners ?? []);
            // Распределяем желаемый остаток по прежним группам. Из каждой оставляем не больше, чем в ней находилось.
            if (wanted !== existing) {
                // remaining — оставшееся количество после предыдущих действий.
                let remaining = wanted;
                // batch — группа заключённых с общим основанием ареста.
                for (const batch of fields.prisoners) {
                    const next = Math.min(remaining, Number(batch.bandits) || 0);
                    batch.bandits = next;
                    remaining -= next;
                }
                // Если администратор добавил заключённых сверх прежнего числа, остаток относим к ручному аресту.
                if (remaining > 0) {
                    // adminBatch — группа заключённых с общим основанием ареста.
                    const adminBatch = fields.prisoners.find(batch => String(batch.raidID) === `admin:${playerID}`);
                    if (adminBatch) adminBatch.bandits = (Number(adminBatch.bandits) || 0) + remaining;
                    else fields.prisoners.push({ raidID: `admin:${playerID}`, capturedTerritoryID: 0, bandits: remaining, generalIds: [], boss: false, adminManual: true });
                }
                fields.prisoners = fields.prisoners.filter(batch => Number(batch.bandits) > 0 || batch.boss || (batch.generalIds ?? []).length > 0);
            }
            fields.eliminated = byId("adminEditEliminated").value === "true";
        // Для участка меняем его собственные параметры. Персональный кошелёк здесь не затрагивается.
        } else if (kind.value === "territory") {
            territoryID = Number(territorySelect.value);
            fields.owner = Number(byId("adminEditOwner").value);
            fields.bandits = Number(byId("adminEditBandits").value);
            fields.activeBandits = Number(byId("adminEditActiveBandits").value);
            fields.region = Number(byId("adminEditRegion").value);
        // Общие параметры относятся ко всей комнате, поэтому для них не нужен выбранный гарнизон.
        } else {
            fields.policeLevel = Number(byId("adminEditPolice").value);
            fields.activePhase = byId("adminEditPhase").value;
            fields.activePlayer = Number(byId("adminEditActivePlayer").value);
            fields.turnNumber = Number(byId("adminEditTurn").value);
        }
        byId("adminEditStatus").textContent = "Сохраняю…";
        // При недоступной связи не выдаём правку за сохранённую.
        if (!adminEditGame({ playerID, territoryID, fields })) byId("adminEditStatus").textContent = "Нет соединения с сервером.";
        else byId("adminEditStatus").textContent = "Изменения отправлены серверу.";
    });
}

// Меню может открыть редактор поверх уже действующего поля.
document.addEventListener("open-admin-game-editor", showAdminGameEditor);

// После хода полиции показывает броски, изменение напряжения и результат рейда. Во время боя откладывает отчёт.
// Значение не возвращает.
export function showPoliceTensionReport(tension) {
    // Отчёт может прийти ещё до закрытия боя. Тогда оставляем его для показа после результата.
    if (!tension) return;
    if (document.getElementById("battleWindow")) {
        pendingPoliceTensionReport = { tension, raid: tension.raid ?? null };
        return;
    }
    // В новых отчётах бывает два кубика. Номер события помогает отличить повторную доставку от новой проверки с
    // тем же числом.
    const policeDice = Array.isArray(tension.dice) ? tension.dice : tension.die == null ? [] : [tension.die];
    // reportKey — ключ отчёта, чтобы не показать его дважды.
    const reportKey = String(tension.id ?? `${tension.levelBefore}:${tension.level}:${policeDice.join(",")}`);
    if (reportKey === lastPoliceTensionReportKey) return;
    lastPoliceTensionReportKey = reportKey;
    document.getElementById("policeTensionReportOverlay")?.remove();
    document.getElementById("policeTensionReportWindow")?.remove();

    // Во время показа броска перекрываем карту, чтобы случайно не выбрать отряд.
    const overlay = document.createElement("div");
    overlay.id = "policeTensionReportOverlay";
    overlay.className = "modal-overlay policeTensionOverlay";
    const modal = document.createElement("section");
    modal.id = "policeTensionReportWindow";
    modal.className = "modalWindow policeTensionReportWindow";
    // Сопоставляем порог облавы с уровнем до и после проверки. Тогда видно, сколько напряжения осталось набрать.
    const raidThreshold = Number(tension.raidThreshold) || 5;
    // В dice храним готовую разметку выпавших полицейских кубиков для окна отчёта.
    const dice = renderBattleDice(policeDice);
    const level = Number(tension.level ?? tension.currentLevel ?? 0);
    const levelBefore = Math.max(0, Number(tension.levelBefore) || 0);
    // levelChange — на сколько меняется напряжение.
    const levelChange = Number(tension.levelChange) || 0;
    // В remaining сохраняем разницу между порогом рейда и новым напряжением. Если порог пройден, показываем ноль.
    const remaining = Math.max(0, raidThreshold - level);
    // Выбираем подпись для оставшихся очков или сообщаем, что облава уже началась.
    const pluralPoints = remaining === 1 ? "пункт" : remaining > 1 && remaining < 5 ? "пункта" : "пунктов";
    const nextRaidText = tension.raidTriggered
        ? `Порог рейда: ${raidThreshold} · рейд начался`
        : `Порог рейда: ${raidThreshold} · осталось ${remaining} ${pluralPoints}`;
    // Показываем значения всех выпавших кубиков. При нападении на полицию важен и второй.
    const diceResultText = policeDice.length === 2
        ? `на двух кубиках выпало ${policeDice.join(" и ")}`
        : `на кубике выпало ${policeDice[0]}`;
    // Объясняем, почему уровень изменился именно на столько и как на него повлияли действия игрока.
    const levelChangeText = Math.abs(levelChange) === 1 ? "1 пункт" : `${Math.abs(levelChange)} пункта`;
    const reason = tension.attacked
        ? `${tension.policeAttacked ? "Было нападение на полицию." : "Была атака на игрока или свободную территорию."}\nПолиция: ${diceResultText}.\nУровень полиции повышается на ${levelChangeText}.`
        : Number(tension.die) === 1 && levelChange === -1
            ? `Атаки не было.\nПолиция: на кубике выпало ${tension.die}.\nУровень полиции уменьшается на 1 пункт.`
            : `Атаки не было.\nПолиция: на кубике выпало ${tension.die}.\nУровень полиции не уменьшается.`;
    // Если началась облава, сообщаем, куда пришла полиция и чем это закончилось для гарнизона.
    const raid = tension.raid;
    const raidMessage = tension.raidTriggered
        ? raid?.territoryID !== undefined
            ? `Порог ${raidThreshold} достигнут. Полиция проводит рейд на территории ${raid.territoryID}.`
            : "Порог достигнут. Полиция проводит рейд, но территорию определить не удалось."
        : "";
    // Окно полиции показывает старое и новое напряжение, знак изменения, выпавшие значения, сведения о рейде и
    // остаток до следующего.
    modal.innerHTML = `<h2>Фаза полиции</h2>
        <p class="policeTensionLevels">${tension.levelBefore ?? 0}<span>${levelChange > 0 ? "+" : "−"}${Math.abs(levelChange)} →</span>${tension.level}</p>
        <p class="policeNextRaid">${nextRaidText}</p>
        <p class="policeTensionReason">${reason}</p>
        ${dice ? `<div class="policeDiceResults">${dice}</div>` : ""}
        ${raidMessage ? `<p class="policeTensionRule">${raidMessage}</p>` : ""}
        <button type="button" id="policeTensionReportClose">Продолжить</button>`;
    // По завершении просмотра убирает отчёт полиции и затемнение. Значение не возвращает.
    const close = () => {
        overlay.remove();
        modal.remove();
    };
    // Закрытие отчёта только возвращает вид на поле. Результат броска уже определён сервером.
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#policeTensionReportClose").addEventListener("click", close);
    document.body.append(overlay, modal);
}

// При показе отчёта вращает кубик полиции и останавливает его на значении, полученном от сервера. После
// завершения не передаёт вызывающему коду отдельного результата.
async function animatePoliceTensionDie(modal, result, index = 0) {
    // В cube находим кубик отчёта полиции с нужным порядковым номером для анимации.
    const cube = modal.querySelector(`.policeDiceResults .battleDieSlot[data-die-index="${index}"] .battleDieCube`);
    // Если игрок уже закрыл окно, летящий кубик больше не нужен.
    if (!cube || !modal.isConnected) return;
    // Измеряем исходную ячейку, чтобы после броска вернуть копию точно на её место.
    const bounds = cube.getBoundingClientRect();
    // В clone помещаем копию кубика со всеми гранями, чтобы двигать её отдельно от оригинала.
    const clone = cube.cloneNode(true);
    // Анимируем отдельную копию. Тогда подписи в отчёте не сдвинутся вслед за кубиком.
    const wrapper = document.createElement("div");
    // Задаём положение и размер временной области для анимации кубика, чтобы она не меняла раскладку окна.
    Object.assign(wrapper.style, {
        position: "fixed", zIndex: "6002", left: `${bounds.left}px`, top: `${bounds.top}px`,
        width: `${bounds.width}px`, height: `${bounds.height}px`, perspective: "700px", pointerEvents: "none"
    });
    // Стили копии кубика меняем отдельно от оригинала, который останется на своём месте в отчёте.
    Object.assign(clone.style, {
        position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
        visibility: "visible"
    });
    clone.style.setProperty("--battle-die-size", `${bounds.width}px`);
    cube.style.visibility = "hidden";
    wrapper.append(clone);
    document.body.append(wrapper);

    // Координаты отсчитываем от центра ячейки с учётом размеров окна.
    const viewportWidth = window.innerWidth;
    // viewportHeight — доступное место в окне браузера.
    const viewportHeight = window.innerHeight;
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    // Кубик влетает из середины нижнего края экрана.
    const startX = viewportWidth / 2 - centerX;
    const startY = viewportHeight + bounds.height - centerY;
    // Случайное место приземления находится между 10 и 90 процентами ширины и высоты, подальше от границы.
    const landingX = viewportWidth * (.1 + Math.random() * .8);
    const landingY = viewportHeight * (.1 + Math.random() * .8);
    // Из точки приземления вычитаем исходный центр. Получаем сдвиг, который нужно показать на экране.
    const dx = landingX - centerX;
    // dy — сдвиг между центрами двух элементов.
    const dy = landingY - centerY;
    // Случайное вращение разнообразит путь. Выпавшее число оно изменить не может.
    const spinX = Math.random() * 360 - 180;
    // spinY — угол вращения кубика вокруг одной оси.
    const spinY = Math.random() * 360 - 180;
    // spinZ — угол вращения кубика вокруг одной оси.
    const spinZ = Math.random() * 360 - 180;
    // Конечный поворот определяется гранью из ответа сервера. Готовим позы полёта, приземления и возврата.
    const face = diceFaceRotation(result);
    // start — начальная точка или исходное значение.
    const start = `translate3d(${startX}px,${startY}px,0) rotateX(45deg) rotateY(45deg) rotateZ(45deg)`;
    const middle = `translate3d(${startX + dx / 2}px,${startY + dy / 2}px,0) rotateX(${spinX}deg) rotateY(${spinY}deg) rotateZ(${spinZ}deg)`;
    const landing = `translate3d(${dx}px,${dy}px,0)`;
    // finalRotation — поворот нужной гранью к зрителю.
    const finalRotation = `rotateX(${face.x}deg) rotateY(${face.y}deg) rotateZ(${face.z}deg)`;
    // Для очередного шага анимации возвращает обещание, которое выполнится через указанное число миллисекунд.
    // При создании ожидания вызываем setTimeout с аргументом resolve. Результат обработчика не используется.
    const pause = duration => new Promise(resolve => window.setTimeout(resolve, duration));

    try {
        // Между частями анимации проверяем, открыт ли ещё отчёт.
        await clone.animate([{ transform: start }, { transform: middle }], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
        if (!modal.isConnected) return;
        await clone.animate([{ transform: middle }, { transform: `${landing} ${finalRotation}` }], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
        // Даём секунду прочитать результат в точке падения, затем возвращаем кубик к подписи.
        await pause(1000);
        if (!modal.isConnected) return;
        await clone.animate([
            { transform: `${landing} ${finalRotation}`, offset: 0 },
            // В промежуточном кадре кубик проходит половину смещения по обеим осям и уже показывает нужную грань.
            { transform: `translate3d(${dx / 2}px,${dy / 2}px,0) ${finalRotation}`, offset: .5 },
            { transform: finalRotation, offset: 1 }
        ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
    } finally {
        wrapper.remove();
        // Когда копия больше не нужна, снова показываем исходный кубик, если окно ещё на странице.
        if (cube.isConnected) cube.style.visibility = "";
    }
}





// При расчёте баланса показывает игроку доходы, расходы на отряд и итоговую сумму. Значение не возвращает.
export function showBalanceWindow(gotMoneyInfo) {
    // Пока игрок читает расчёт, щелчки по суммам не должны отдавать приказы на поле.
    const overlay = document.createElement("div");
    overlay.id = "balanceOverlay";
    overlay.className = "modal-overlay";

    const modal = document.createElement("div");
    modal.id = "balanceWindow";
    modal.className = "modalWindow balanceWindow";

    // Доход от отдельных владений и надбавки за целые районы показываем раздельно.
    const balancePlayer = activeGameState?.playersState?.find(item => Number(item.id) === Number(gotMoneyInfo.playerID))
        ?? activeGameState?.playersState?.find(item => Number(item.id) === Number(activeGameState?.gameState?.activePlayer));
    // territoryIncome — доход от всех своих территорий.
    const territoryIncome = gotMoneyInfo.playerTerritories * activeGameState.gameSettings.prices.territoriesPrice;
    // monopolyIncome — доплата за полностью занятые районы.
    const monopolyIncome = gotMoneyInfo.playerMonopoly * activeGameState.gameSettings.prices.monopolyPrice;
    // К постоянному доходу прибавляем содержание армии с учётом знака ставок комнаты.
    const legalIncome = Number(gotMoneyInfo.legalIncome ?? 200);
    // banditCost — вклад этого вида бойцов в расходы.
    const banditCost = gotMoneyInfo.playerBandits * activeGameState.gameSettings.prices.banditsPrice;
    // generalCost — вклад этого вида бойцов в расходы.
    const generalCost = gotMoneyInfo.playerGenerals * activeGameState.gameSettings.prices.generalsPrice;
    // В totalChange соберём общий итог за ход. Ставки бойцов уже учитывают знак расхода.
    const totalChange =
        // Складываем доходы с территорий, монополий и постоянную выплату со ставками содержания всех бандитов и
        // генералов.
        territoryIncome + monopolyIncome + legalIncome + banditCost + generalCost;

    // Для строк баланса возвращает денежную сумму с разделением разрядов, знаком и обозначением тысяч долларов.
    const formatMoney = amount =>
        // Единая запись сумм помогает отличить расходы от поступлений и сверить остаток.
        `${amount > 0 ? "+" : ""}${amount.toLocaleString("ru-RU")} 000 $`;

    // В окно баланса подставляем количество территорий, монополий и бойцов, их вклад в доходы и расходы, затем итог.
    // Внизу размещаем подтверждение.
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

    // После просмотра баланса убирает окно и затемнение. Значение не возвращает.
    const closeWindow = () => {
        overlay.remove();
        modal.remove();
    };

    // Нажатие на сумму оставляет расчёт открытым. По фону можно вернуться к карте.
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

// После выбора откуда идти подсвечивает соседние владения игрока и возвращает их номера.
export function showMoveTerrTarget(gotMoveInfo){
    // Схема задаёт соседство, а текущие хозяева определяют, куда можно пройти без боя.
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(gotMoveInfo.fromTerrID));
    const targets = (source?.neighbors ?? []).map(Number).filter(neighborID => {
        const territory = activeTerritoriesState?.find(item => Number(item.id) === neighborID);
        return territory && Number(territory.owner) === Number(gotMoveInfo.terrOwner);
    });
    // Цвет игрока связывает разрешённые направления с его гарнизоном.
    const owner = activeGameState?.playersState?.find(item => Number(item.id) === Number(gotMoveInfo.terrOwner));
    const color = hexToRgb(owner?.color ?? "#e7be54") ?? { r: 231, g: 190, b: 84 };
    targets.forEach(territoryID => colorPolygon(territoryID, color.r, color.g, color.b, 0.5));
    // По списку целей вызывающая функция поймёт, есть ли вообще куда идти.
    return targets;
};

// Перед уходом с территории предлагает покинуть её, выбрать обычный переход или отменить решение. Значение не
// возвращает.
export function showAbandonTerritoryWindow(gotMoveInfo, onConfirm, onNormalMove, onCancel) {
    document.getElementById("moveOverlay")?.remove();
    document.getElementById("moveWindow")?.remove();
    // Полный уход отдаёт землю. Уточняем выбор до переноса последнего бандита.
    const overlay = document.createElement("div");
    overlay.id = "moveOverlay";
    const modal = document.createElement("div");
    modal.id = "moveWindow";
    modal.className = "modalWindow attackWindow";
    // В extraUnits перечисляем командиров, которые уйдут вместе с последним бандитом. Пропускаем отсутствующих.
    const extraUnits = [gotMoveInfo.abandonBoss ? "Босс" : null, gotMoveInfo.abandonGeneral ? "генерал" : null].filter(Boolean);
    // Напоминаем про командиров, которые тоже уйдут. Обычный вариант предлагаем только при доступном движении.
    const extraUnitMessage = extraUnits.length ? ` Также уйдут: ${extraUnits.join(" и ")}.` : "";
    // normalMoveButton — кнопка перехода без полного ухода.
    const normalMoveButton = gotMoveInfo.activeBoss || gotMoveInfo.activeGeneral
        ? `<button class="gameModalButton gameModalButtonSecondary" id="moveAbandonNormal" type="button">Обычное движение</button>` : "";
    // Показываем, кто покинет территорию. Дальше можно выбрать полный уход, обычное перемещение или отмену.
    modal.innerHTML = `
        <div class="moveWindowTitle">Покинуть территорию ${gotMoveInfo.fromTerrID}?</div>
        <div id="moveGarrisonHint">Последний бандит уйдёт, территория станет свободной. Выберите свою соседнюю территорию для отхода.${extraUnitMessage}</div>
        <div class="doubleAttackActions">
            <button class="gameModalButton" id="moveAbandonConfirm" type="button">Покинуть территорию</button>
            ${normalMoveButton}
            <button class="gameModalButton gameModalButtonSecondary" id="moveAbandonCancel" type="button">Отмена</button>
        </div>`;
    // После выбора действия убирает окно подтверждения ухода и его фон. Значение не возвращает.
    const close = () => { overlay.remove(); modal.remove(); };
    // При отказе от выбора не отправляем приказ на сервер.
    overlay.addEventListener("click", () => { close(); onCancel?.(); });
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#moveAbandonCancel").addEventListener("click", () => { close(); onCancel?.(); });
    modal.querySelector("#moveAbandonConfirm").addEventListener("click", () => { close(); onConfirm?.(); });
    modal.querySelector("#moveAbandonNormal")?.addEventListener("click", () => { close(); onNormalMove?.(); });
    document.body.append(overlay, modal);
}

// Когда известен путь, открывает выбор бандитов и командиров для перемещения. Значение не возвращает.
export function showMoveWindow(gotMoveInfo) {
    // Отдельно выбираем число бандитов и участие командиров, не меняя гарнизон до подтверждения.
    const overlay = document.createElement("div");
    overlay.id = "moveOverlay";
    const modal = document.createElement("div");
    modal.id = "moveWindow";
    modal.className = "modalWindow attackWindow";

    // В форме движения указываем направление и добавляем ползунок бандитов, флажки командиров и кнопки решения.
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
    // Игрок может нажимать на флажки и двигать ползунок без закрытия окна.
    modal.addEventListener("click", event => event.stopPropagation());
    // По окончании выбора убирает окно движения с затемнением. Значение не возвращает.
    const close = () => { overlay.remove(); modal.remove(); };
    overlay.addEventListener("click", close);

    document.body.append(overlay, modal);

    // Рядом с ползунком показываем точное число выбранных людей.
    const banditsSlider = modal.querySelector("#moveBandits");
    // banditsValue — отображаемое количество бандитов.
    const banditsValue = modal.querySelector("#moveBanditsValue");
    // В boss находим флажок, которым включают босса в переход.
    const boss = modal.querySelector("#moveBoss");
    // В general находим флажок для отправки генерала.
    const general = modal.querySelector("#moveGeneral");
    // При изменении состава пересчитывает ограничения и обновляет доступные элементы формы движения. Значение не
    // возвращает.
    const updateSelection = () => {
        // Из гарнизона вычитаем число уходящих. Босс и генерал считаются отдельно, поэтому можно послать командира
        // без бандитов.
        banditsValue.textContent = banditsSlider.value;
        modal.querySelector("#moveGarrisonHint").textContent = `На территории останется бандитов: ${gotMoveInfo.totalBandits - Number(banditsSlider.value)}`;
        modal.querySelector("#moveButton").disabled = Number(banditsSlider.value) + Number(boss.checked) + Number(general.checked) < 1;
    };

    // При каждом изменении проверяем, что выбран хотя бы кто-то. Пустой приказ отправить нельзя.
    banditsSlider.addEventListener("input", updateSelection);
    boss.addEventListener("change", updateSelection);
    general.addEventListener("change", updateSelection);
    modal.querySelector("#moveCancelButton").addEventListener("click", close);
    updateSelection();

    modal.querySelector("#moveButton").addEventListener("click", () => {
        // В запрос попадают только согласованные конечные точки и состав. После проверки сервер сообщит о движении
        // всей комнате.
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


// После подтверждения движения направляет фишку босса в её место на новой территории. Значение не возвращает.
export function animation_moveBoss(input){

    // Для движения босса нужны его фишка и точка на выбранной территории. При отсутствии любой из них пропускаем
    // анимацию.
    let bossPosition = activeMapData.territories.find(ter => Number(ter.id) === Number(input.toTerrID))?.boss;
    const bossToken = document.getElementById(`p_${input.playerID}_boss`);
    if (!bossToken || !bossPosition) return;
    animateSvgToken(bossToken, bossPosition[0] * scale, bossPosition[1] * scale);

}

// После подтверждения движения находит выбранного генерала и перемещает его фишку к цели. Значение не
// возвращает.
export function animation_moveGeneral(input) {
    // Определяем, какой именно генерал уходит с исходного участка, чтобы остальные остались на месте.
    const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(input.playerID));
    // generalID — номер генерала, чтобы отличить его от остальных.
    const generalID = Number.isInteger(Number(input.generalIndex))
        ? Number(input.generalIndex)
        : player?.generals?.findIndex(g => Number(g.pos) === Number(input.fromTerrID));
    // В качестве цели берём место для генерала. Оно не совпадает с центром фишки бандитов.
    const newGeneralPosition = activeMapData.territories.find(ter => Number(ter.id) === Number(input.toTerrID))?.generals;
    const generalToken = generalID >= 0 ? document.getElementById(`p_${player.id}_general_${generalID + 1}`) : null;

    if (generalID === -1 || !generalToken || !newGeneralPosition) return;

    animateSvgToken(generalToken, newGeneralPosition[0] * scale, newGeneralPosition[1] * scale);
}

// Для перехода фишки находит её текущую точку и запускает движение. Без начальной точки сразу ставит на место.
// Значение не возвращает.
function animateSvgToken(token, x, y, duration = 700) {
    // Если прежнюю позицию прочитать нельзя, сразу размещаем фигуру в конце пути.
    const start = readSvgTranslation(token);
    if (!start) {
        token.setAttribute("transform", `translate(${x} ${y})`);
        return;
    }
    animateSvgTranslation(token, start, { x, y }, duration);
}

// При перемещении рисунка запускает последовательность кадров от начальной до конечной точки. Значение не
// возвращает.
function animateSvgTranslation(element, start, end, duration) {
    // Время отсчитываем от начала движения, чтобы скорость не зависела от частоты обновления экрана.
    const startedAt = performance.now();
    // На каждом кадре вычисляет пройденную часть пути, передвигает рисунок и при необходимости просит ещё кадр.
    // Значение не возвращает.
    const frame = now => {
        // progress — пройденная доля пути. Делим время с начала движения на его длительность, ограничивая результат
        // единицей.
        const progress = Math.min(1, (now - startedAt) / duration);
        // eased — та же доля с плавным разгоном и торможением. В середине движения коэффициент равен 0,5.
        const eased = progress * progress * (3 - 2 * progress);
        // Для x берём начальную координату и прибавляем пройденную долю расстояния по горизонтали.
        const x = start.x + (end.x - start.x) * eased;
        // Так же находим y по вертикали. Например, на полпути из 20 в 60 получим 40.
        const y = start.y + (end.y - start.y) * eased;
        element.setAttribute("transform", `translate(${x} ${y})`);
        // Если не дошли до конца пути, просим браузер вызвать frame перед следующей отрисовкой.
        if (progress < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}

// При передвижении отряда показывает перемещение бандитов и обновляет численность. Значение не возвращает.
export function animation_moveBandits(input) {
    // Обе территории и владелец должны существовать на текущей карте. Иначе непонятно, откуда и куда вести фишку.
    const from = activeGameState?.territoriesState?.find(t => Number(t.id) === Number(input.fromTerrID));
    // to — конец пути или место назначения.
    const to = activeGameState?.territoriesState?.find(t => Number(t.id) === Number(input.toTerrID));
    const player = activeGameState?.playersState?.find(p => Number(p.id) === Number(input.playerID));
    if (!from || !to || !player) return;

    //from.bandits -= input.bandits;
    //from.activeBandits -= input.bandits;

    // Исходный гарнизон уменьшается сразу при выходе группы, а принимающий вырастет при её прибытии.
    const fromObject = document.getElementById(`t_${input.fromTerrID}_bandit`);
    // toObject — фишка или подпись в начале либо конце движения.
    const toObject = document.getElementById(`t_${input.toTerrID}_bandit`);
    // fromText — фишка или подпись в начале либо конце движения.
    const fromText = fromObject?.querySelector("text");

    if (fromText) fromText.textContent = from.bandits;
    if (!fromObject || !toObject) return;

    // Путь строим между реальными центрами фишек в одной системе координат.
    const svg = fromObject.ownerSVGElement;
    const start = readSvgTranslation(fromObject);
    const end = readSvgTranslation(toObject);
    if (!start || !end) return;

    // В group собираем временную фишку с кружком и подписью. Она пройдёт по карте от начала к концу пути.
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    // Для движения создаём отдельный кружок с числом. Оба постоянных гарнизона остаются на карте.
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");

    // Используем цвет владельца, а цифру делаем контрастной, чтобы число было видно в движении.
    const playerRGBcolor = hexToRgb(player.color) ?? { r: 120, g: 120, b: 120 };
    // brightness — яркость фона для подбора читаемой надписи.
    const brightness = (playerRGBcolor.r * 299 + playerRGBcolor.g * 587 + playerRGBcolor.b * 114) / 1000;
    // contrastColor — контрастный цвет надписи на фишке.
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
        // По прибытии переносим численность на постоянную фишку назначения.
        const toText = toObject.querySelector("text");
        if (toText) toText.textContent = to.bandits;
    // Выполняем отложенную часть обновления через тысячу миллисекунд, то есть через секунду.
    }, 1000);
}

// Перед анимацией возвращает текущее смещение рисунка по двум осям или null, если прочитать его не удалось.
function readSvgTranslation(element) {
    // Сначала ищем сдвиг в готовых координатах браузера. Если они недоступны, пробуем прочитать положение из
    // надписи transform.
    const matrix = element.transform?.baseVal?.consolidate()?.matrix;
    if (matrix && Number.isFinite(matrix.e) && Number.isFinite(matrix.f)) return { x: matrix.e, y: matrix.f };
    // match — части строки, совпавшие с образцом.
    const match = element.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/);
    // Если положение неизвестно, пропускаем полёт вместо старта из случайного угла карты.
    return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
}







/*
============================================================
=========================  ATTACK  =========================
============================================================
*/


// При выборе исходной территории подсвечивает цели атаки и возвращает их номера либо false при неудаче.
export function showAttackTerrTarget(gotAttackInfo){
    // Без исходного участка нельзя определить, до каких соседей дотянется атака.
    const source = activeMapData?.territories?.find(item => Number(item.id) === Number(gotAttackInfo.fromTerrID));
    if (!source) return false;
    // Выбираем чужие или свободные земли с общей границей. Когда таких нет, второй щелчок не нужен.
    const targets = (source.neighbors ?? [])
        .map(neighborID => ({ id: Number(neighborID), state: activeTerritoriesState?.find(item => Number(item.id) === Number(neighborID)) }))
        .filter(item => item.state && Number(item.state.owner) !== Number(gotAttackInfo.terrOwner));
    if (!targets.length) return false;

    // Для каждого соседа выбираем цвет подсветки по владельцу. Номер называем neighborID, данные территории — state.
    // Отдельного результата нет.
    targets.forEach(({ id: neighborID, state }) => {
        // Цвет подсветки зависит от нынешнего владельца. Отрицательный номер принадлежит полиции, ноль означает
        // свободную землю.
        const enemyID = Number(state.owner);
        //console.log("Terr ",neighborID," Owner: ",enemyID);
        let enemyColor;
        if (enemyID>0){
            enemyColor = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === enemyID)?.color ?? "#e7be54") ?? { r: 231, g: 190, b: 84 };
        } else if(enemyID<0) {enemyColor= {r:0,g:0,b:0,a:0.8}
        } else {enemyColor= hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(gotAttackInfo.terrOwner))?.color ?? "#e7be54") ?? { r: 231, g: 190, b: 84 };}

        colorPolygon(neighborID,enemyColor.r,enemyColor.g,enemyColor.b,1);
    });
    // Для проверки следующего щелчка достаточно номеров предложенных целей.
    return targets.map(item => item.id);

};



// После выбора противника открывает настройку отряда для одиночной или совместной атаки. Значение не возвращает.
export function showAttackWindow(gotAttackInfo) {
    closeBattleWindow();
    document.getElementById("attackOverlay")?.remove();
    document.getElementById("attackWindow")?.remove();
    // Пока выбирается состав отряда, карта под окном не должна принимать новое направление атаки.
    const overlay = document.createElement("div");
    overlay.id = "attackOverlay";
    const modal = document.createElement("div");
    modal.id = "attackWindow";
    modal.className = "modalWindow attackWindow";
    // Общий размер гарнизона нужен, чтобы отличить обычную атаку от полного ухода с территории.
    const sourceUnits = gotAttackInfo.totalBandits + Number(gotAttackInfo.activeBoss)
        + Number(gotAttackInfo.sourceGeneralCount || 0);

    // В форме атаки задаём исходный предел ползунка. Вычитаем одного бандита для охраны исходной земли и
    // ограничиваем результат снизу нулём. Дальше учитываем выбор командиров.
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
    // Внутри окна можно менять состав. Щелчок мимо окна позволяет отказаться от нападения.
    modal.addEventListener("click", event => event.stopPropagation());
    overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); clearAllTerrTarget(); });
    document.body.append(overlay, modal);

    // Ползунок и флажки относятся к разным видам войск. Их количество проверяем вместе перед отправкой.
    const slider = modal.querySelector("#attackBandits");
    // В boss находим флажок участия босса в атаке.
    const boss = modal.querySelector("#attackBoss");
    // В general находим флажок участия генерала в атаке.
    const general = modal.querySelector("#attackGeneral");
    // В abandonTerritory находим переключатель полного ухода с исходной территории.
    const abandonTerritory = modal.querySelector("#attackAbandonTerritory");
    // Обычная и совместная атака имеют разные ограничения, поэтому у каждой своя кнопка.
    const button = modal.querySelector("#attackButton");
    const doubleButton = modal.querySelector("#doubleAttackButton");
    // Объясняем заранее, почему для занятия свободной земли недостаточно одних командиров.
    const emptyTerritoryHint = gotAttackInfo.captureEmpty
        ? '<div id="attackEmptyTerritoryHint">Для захвата пустой территории нужно отправить минимум 3 бандитов.</div>' : "";
    if (emptyTerritoryHint) modal.querySelector("#attackGarrisonHint").insertAdjacentHTML("beforebegin", emptyTerritoryHint);
    // Прежний выбор сохраняем отдельно, чтобы его можно было вернуть после отключения полного ухода.
    let manualSelection = { bandits: Number(slider.value), boss: boss.checked, general: general.checked };
    // При изменении состава атаки пересчитывает допустимое число бандитов и доступность кнопок. Значение не
    // возвращает.
    const updateSelection = () => {
        // При полном уходе отправляем все доступные фигуры, частичный выбор здесь потерял бы смысл.
        const abandoning = abandonTerritory.checked;
        if (abandoning) {
            slider.max = String(gotAttackInfo.totalBandits);
            slider.value = String(gotAttackInfo.totalBandits);
            boss.checked = Boolean(gotAttackInfo.activeBoss);
            general.checked = Number(gotAttackInfo.sourceGeneralCount) > 0;
        // При обычной атаке считаем каждого выбранного командира одной фигурой.
        } else {
            // selectedBoss — командиры, выбранные для действия.
            const selectedBoss = Number(boss.checked);
            // selectedGeneral — командиры, выбранные для действия.
            const selectedGeneral = Number(general.checked);
            // Оставляем дома минимум одного бандита и не разрешаем ползунку выбрать весь гарнизон вместе с командирами.
            const maxBandits = Math.max(0, Math.min(gotAttackInfo.totalBandits - 1,
                sourceUnits - selectedBoss - selectedGeneral - 1));
            slider.max = String(maxBandits);
            // После изменения состава прежнее число могло стать недопустимым. Уменьшаем его до нового предела.
            if (Number(slider.value) > maxBandits) slider.value = String(maxBandits);
        }
        slider.disabled = abandoning;
        // При полном уходе состав уже известен. В остальных случаях нельзя поставить флажок отсутствующего командира.
        boss.disabled = abandoning || !gotAttackInfo.activeBoss;
        general.disabled = abandoning || !gotAttackInfo.activeGeneral;
        modal.querySelector("#attackBanditsValue").textContent = slider.value;
        modal.querySelector("#attackBanditsMax").textContent = slider.max;
        // Для сравнения с гарнизоном учитываем всех уходящих генералов, даже когда у них один флажок.
        const selected = Number(slider.value) + Number(boss.checked)
            // При полном уходе добавляем всех генералов с исходной земли, при обычной атаке — одного или ноль по флажку.
            + (abandoning ? Number(gotAttackInfo.sourceGeneralCount) || 0 : Number(general.checked));
        button.disabled = abandoning
            // Обычная атака требует непустого отряда. Для свободной земли отдельно проверяем минимум в три бандита.
            ? selected !== sourceUnits
            : selected < 1 || selected >= sourceUnits;
        // Совместную атаку нельзя начать с полным уходом. Показываем, сколько людей останется защищать дом.
        button.disabled ||= selected < 1
            || (gotAttackInfo.captureEmpty && Number(slider.value) < 3);
        doubleButton.disabled = abandoning || selected < 1 || selected >= sourceUnits;
        modal.querySelector("#attackGarrisonHint").textContent = abandoning
            ? "В бой уйдут все фигуры; территория освободится, если отряд не вернётся."
            : `На территории останется бандитов: ${gotAttackInfo.totalBandits - Number(slider.value)}`;
    };
    // Пересчитываем доступные действия сразу, пока игрок ещё меняет отряд.
    slider.addEventListener("input", updateSelection);
    boss.addEventListener("change", updateSelection);
    general.addEventListener("change", updateSelection);
    abandonTerritory.addEventListener("change", () => {
        // Перед выбором всей армии запоминаем ручной состав. При возврате не придётся набирать отряд заново.
        if (abandonTerritory.checked) {
            // В manualSelection запоминаем положение ползунка и оба флажка, чтобы сохранить выбор отряда.
            manualSelection = { bandits: Number(slider.value), boss: boss.checked, general: general.checked };
        } else {
            slider.value = String(manualSelection.bandits);
            boss.checked = manualSelection.boss;
            general.checked = manualSelection.general;
        }
        updateSelection();
    });
    updateSelection();
    // В одиночной атаке подтверждение уже отправляет приказ. Указываем также решение об уходе с исходной земли.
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
    // Для совместной атаки сохраняем вклад организатора. Дальше нужно выбрать, откуда может прийти помощь.
    doubleButton.addEventListener("click", () => {
        const organizer = { fromTerrID: gotAttackInfo.fromTerrID, toTerrID: gotAttackInfo.toTerrID,
            bandits: Number(slider.value), boss: boss.checked, general: general.checked, generalIndex: gotAttackInfo.generalIndex };
        overlay.remove(); modal.remove();
        beginDoubleAttackSelection(organizer);
    });
}

// При переговорах показывает выбор сил союзника и передаёт состав или отмену вызывающему коду. Значение не
// возвращает.
export function showDoubleAttackOfferComposer({ maxBandits = 0, hasBoss = false, generalIndexes = [], title = "Состав союзника",
    sourcePlayerID = null, sourceTerritoryID = null, ownLabel = "Ваш состав", initialForce = {}, otherForce = null, onSubmit, onCancel }) {
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    // В этом окне каждый союзник согласует свой вклад до начала боя.
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    // Создаём форму предложения. У союзника оставляем одного бандита, ограничиваем выбор остальными и подставляем
    // действующие условия переговоров.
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
    // Изменения флажков не должны закрывать переговоры или случайно подтвердить условия.
    modal.addEventListener("click", event => event.stopPropagation());
    // При щелчке мимо окна убираем его с фоном и сообщаем об отмене, если есть кому. Значение не возвращаем.
    overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    document.body.append(overlay, modal);
    // В bandits находим ползунок числа бандитов, а в boss и general два флажка командиров союзного отряда.
    const bandits = modal.querySelector("#doubleBandits"), boss = modal.querySelector("#doubleBoss"), general = modal.querySelector("#doubleGeneral");
    // При выборе фигур обновляет показатели отряда в предложении союзнику. Значение не возвращает.
    const update = () => {
        // Союзник обязан оставить одного бандита на исходной территории.
        const maxAllowed = Math.max(0, maxBandits - 1);
        bandits.max = String(maxAllowed);
        // Если прежний выбор превышает доступный запас, исправляем его и обновляем видимый остаток.
        if (Number(bandits.value) > maxAllowed) bandits.value = String(maxAllowed);
        modal.querySelector("#doubleBanditValue").textContent = bandits.value;
        // В selected складываем бандитов и отмеченных командиров. Отмеченный флажок даёт единицу, снятый даёт ноль.
        const selected = Number(bandits.value) + Number(boss.checked) + Number(general.checked);
        modal.querySelector("#doubleSubmit").disabled = selected < 1;
        modal.querySelector("#doubleOwnForcePreview").innerHTML = doubleAttackForceRow({
            playerID: sourcePlayerID, territoryID: sourceTerritoryID, role: ownLabel,
            // Отправляем состав одним объектом. Число бандитов берём с ползунка, а участие командиров по отметкам двух
            // флажков.
            force: { bandits: Number(bandits.value), boss: boss.checked, general: general.checked }
        });
    };
    // Кнопка подтверждения зависит от всего отряда, поэтому изменения командиров тоже требуют пересчёта.
    bandits.addEventListener("input", update); boss.addEventListener("change", update); general.addEventListener("change", update); update();
    // Кнопка отмены закрывает окно и вызывает переданное действие отмены. Значение не возвращает.
    modal.querySelector("#doubleCancel").addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    // При подтверждении читаем состав союзника и отдаём его через onSubmit. Значение обработчика кнопки не
    // используется.
    modal.querySelector("#doubleSubmit").addEventListener("click", () => {
        // При встречном предложении стараемся сохранить прежнего генерала, если он ещё доступен в этом гарнизоне.
        const preferredGeneralIndex = Number(initialForce.generalIndex);
        // generalIndex — номер генерала, чтобы отличить его от остальных.
        const generalIndex = general.checked
            ? (generalIndexes.includes(preferredGeneralIndex) ? preferredGeneralIndex : Number(generalIndexes[0]))
            : null;
        onSubmit?.({ bandits: Number(bandits.value), boss: boss.checked, general: general.checked, generalIndex });
        overlay.remove(); modal.remove();
    });
}

// Перед вставкой в окно возвращает текст, в котором специальные символы HTML заменены безопасными обозначениями.
function escapeModalText(value) {
    // Имена и подписи должны отображаться буквально, даже если в них есть кавычки и символы разметки.
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

// Для переговоров возвращает строку разметки с участником, исходной территорией и составом его отряда.
function doubleAttackForceRow({ playerID, territoryID, force = {}, role = "Отряд" } = {}) {
    // У каждой группы свой владелец. По цвету и имени можно сразу понять, чьи силы показаны.
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID));
    const color = /^#[\da-f]{6}$/i.test(player?.color ?? "") ? player.color : "#b99c66";
    const playerName = player?.name || (playerID == null ? "Игрок" : `Игрок ${playerID}`);
    // Бандитов считаем по числу, а командиров в этой заявке по одному за каждый выбранный вид.
    const bandits = Math.max(0, Number(force.bandits) || 0);
    const generals = Number(Boolean(force.general));
    const bosses = Number(Boolean(force.boss));
    // Дублируем состав словами и значками, чтобы его можно было сверить перед согласием.
    const unitBadges = battleForceBadges(bandits, generals, bosses, color);
    const summary = [bandits ? `${bandits} бандитов` : "", generals ? "генерал" : "", bosses ? "босс" : ""]
        .filter(Boolean).join(" · ") || "Состав не выбран";
    // Возвращаем строку с ролью, владельцем и составом отряда, окрашенную в цвет его территории.
    return `<div class="doubleContributionRow" style="--territory-owner-color:${color}">
        <div class="doubleContributionInfo"><span>${escapeModalText(role)}</span><strong>${escapeModalText(playerName)}</strong><small>С территории №${escapeModalText(territoryID ?? "—")}</small></div>
        <div class="doubleContributionTokens">${unitBadges}<small>${escapeModalText(summary)}</small></div>
    </div>`;
}

// Для показа маршрута возвращает разметку карточки территории с подписью и цветом.
function doubleAttackTerritoryCard(id, title) {
    // Схема подсказывает район и название, текущее состояние партии показывает владельца цели.
    const state = activeTerritoriesState?.find(item => Number(item.id) === Number(id));
    const mapTerritory = activeMapData?.territories?.find(item => Number(item.id) === Number(id));
    const owner = activeGameState?.playersState?.find(item => Number(item.id) === Number(state?.owner));
    const district = mapTerritory?.region ?? Math.floor(Number(id) / 10);
    // Для полиции и нейтральной земли нет карточки игрока, поэтому нужны отдельные подписи.
    const color = /^#[\da-f]{6}$/i.test(owner?.color ?? "") ? owner.color : "#b99c66";
    const ownerName = Number(state?.owner) > 0 ? (owner?.name || `Игрок ${state.owner}`)
        : Number(state?.owner) === -1 ? "Полиция" : Number(state?.owner) === -2 ? "Департамент" : "Свободная территория";
    // Возвращаем карточку пути с названием, номером земли и районом. Цвет обозначает владельца.
    return `<div class="doubleRouteCard" style="--territory-owner-color:${color}">
        <span class="doubleRouteRole">${escapeModalText(title)}</span>
        <strong>Территория №${escapeModalText(id)}</strong>
        <small>Район ${escapeModalText(district)} · ${escapeModalText(ownerName)}</small>
    </div>`;
}

// По сообщению о совместной атаке показывает условия и доступные участнику варианты ответа. Значение не
// возвращает.
export function showDoubleAttackNegotiation(info, roomID, actorID) {
    // Встречное предложение меняет того, кто отвечает. Имена обеих сторон помогают проверить адресата.
    const isCounter = Boolean(info.counter);
    const name = activeGameState?.playersState?.find(item => Number(item.id) === Number(info.organizerID))?.name || `Игрок ${info.organizerID}`;
    const helperTerritoryOwner = activeTerritoriesState?.find(item => Number(item.id) === Number(info.helperTerrID))?.owner;
    const helperName = activeGameState?.playersState?.find(item => Number(item.id) === Number(helperTerritoryOwner))?.name || `Игрок ${helperTerritoryOwner}`;
    // По желанию изменить предложение открывает выбор нового состава союзного отряда. Значение не возвращает.
    const askComposer = () => {
        // Владелец окна может быть и инициатором, и помощником. Редактировать ему можно только свою часть
        // предложения.
        const actorIsOrganizer = Number(actorID) === Number(info.organizerID);
        // ownPlayerID — номер одного из участников переговоров.
        const ownPlayerID = actorIsOrganizer ? Number(info.organizerID) : Number(helperTerritoryOwner);
        // ownTerritoryID — номер владения участника переговоров.
        const ownTerritoryID = actorIsOrganizer ? Number(info.fromTerrID) : Number(info.helperTerrID);
        // Для изменения вклада ищем фигуры на собственном участке участника переговоров.
        const ownPlayer = activeGameState?.playersState?.find(item => Number(item.id) === ownPlayerID);
        // ownTerritory — собственная сторона переговоров.
        const ownTerritory = activeTerritoriesState?.find(item => Number(item.id) === ownTerritoryID);
        const generals = (ownPlayer?.generals ?? []).map((g, index) => Number(g.pos) === ownTerritoryID ? index : -1).filter(index => index >= 0);
        const hasBoss = Number(ownPlayer?.boss?.pos) === ownTerritoryID;
        // Условия другого игрока нужны для сравнения. Они останутся в новом предложении без изменений.
        const otherPlayerID = actorIsOrganizer ? Number(helperTerritoryOwner) : Number(info.organizerID);
        // otherTerritoryID — номер владения участника переговоров.
        const otherTerritoryID = actorIsOrganizer ? Number(info.helperTerrID) : Number(info.fromTerrID);
        const otherPlayerForce = actorIsOrganizer ? info.offer : info.organizerRequest;
        const ownForce = actorIsOrganizer ? info.organizerRequest : info.offer;
        // Подпись объясняет, кто уже предложил свой состав, а кому предстоит ответить.
        const otherForceLabel = actorIsOrganizer ? `${helperName} отправляет` : `${name} отправляет`;
        showDoubleAttackOfferComposer({ title: "Ваш состав для двойной атаки", maxBandits: Number(ownTerritory?.bandits) || 0, hasBoss, generalIndexes: generals,
            sourcePlayerID: ownPlayerID, sourceTerritoryID: ownTerritoryID, initialForce: ownForce,
            // Подписываем собственный отряд по роли игрока в переговорах.
            ownLabel: actorIsOrganizer ? "Ваш основной отряд" : "Ваш отряд союзника",
            // Передаём для сравнения номер второго игрока, его территорию, согласованный состав и подпись.
            otherForce: { playerID: otherPlayerID, territoryID: otherTerritoryID, force: otherPlayerForce, role: otherForceLabel },
            onSubmit: offer => respondDoubleAttack(roomID, info.negotiationID, "counter", offer, actorID),
            onCancel: () => showDoubleAttackNegotiation(info, roomID, actorID) });
    };
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    // Отделяем обсуждение условий от карты, чтобы выбор ответа не запустил обычную атаку.
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    // При обмене предложениями первоначальная роль организатора сохраняется.
    const organizerTerritory = info.fromTerrID ?? "?";
    const helperContributionRole = Number(info.offerFromID) === Number(actorID)
        ? "Ваш состав помощника"
        : `${Number(info.offerFromID) === Number(info.organizerID) ? name : helperName} предложил состав помощника`;
    // На одном экране показываем цель и обе группы, чтобы участник мог оценить общие силы.
    const targetCard = doubleAttackTerritoryCard(info.targetID, "Общая цель");
    // contributions — вклады участников в совместную атаку.
    const contributions = `<div class="doubleContributionList">
        ${doubleAttackForceRow({ playerID: info.organizerID, territoryID: organizerTerritory,
            force: info.organizerRequest, role: Number(actorID) === Number(info.organizerID) ? "Ваш основной отряд" : `${name} отправляет` })}
        ${doubleAttackForceRow({ playerID: helperTerritoryOwner, territoryID: info.helperTerrID,
            force: info.offer, role: helperContributionRole })}
        </div><div class="doubleAttackTarget"><span>Цель атаки</span> <b>→</b> ${targetCard}</div>`;
    // Показываем оба отряда и направление общей атаки. Заголовок отличает первое предложение от встречного.
    modal.innerHTML = `<div class="moveWindowTitle">${isCounter ? "Встречное предложение" : "Приглашение к двойной атаке"}</div>
        <p class="doubleAttackIntro"><strong>${isCounter ? "Обсуждение состава атаки" : `${escapeModalText(name)} приглашает вас`}</strong></p>
        ${contributions}
        <div class="doubleAttackActions"><button class="gameModalButton" id="doubleAccept" type="button">Согласиться</button><button class="gameModalButton gameModalButtonSecondary" id="doubleCounter" type="button">Предложить свой состав</button><button class="gameModalButton gameModalButtonSecondary" id="doubleDecline" type="button">${isCounter ? "Отменить переговоры" : "Отказаться"}</button></div>`;
    // Ответ даём отдельным действием. Щелчки по данным армии не должны подтверждать нападение.
    modal.addEventListener("click", event => event.stopPropagation());
    overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); });
    document.body.append(overlay, modal);
    modal.querySelector("#doubleAccept").addEventListener("click", () => { respondDoubleAttack(roomID, info.negotiationID, "accept", null, actorID); overlay.remove(); modal.remove(); });
    modal.querySelector("#doubleCounter").addEventListener("click", () => { overlay.remove(); modal.remove(); askComposer(); });
    modal.querySelector("#doubleDecline").addEventListener("click", () => {
        // Организатор может отменить собственную инициативу, помощник отклоняет приглашение. Сервер различает эти
        // ответы.
        const action = isCounter && Number(actorID) === Number(info.organizerID) ? "cancel" : "decline";
        respondDoubleAttack(roomID, info.negotiationID, action, null, actorID); overlay.remove(); modal.remove();
    });
}

// При отказе союзника предлагает организатору атаковать самому или отменить нападение. Значение не возвращает.
export function showDoubleAttackDeclined(info, actorID, onSolo, onCancel) {
    document.getElementById("doubleAttackOverlay")?.remove(); document.getElementById("doubleAttackWindow")?.remove();
    // После отказа поясняем, почему бой не начался. Положение войск при этом остаётся прежним.
    const overlay = document.createElement("div"); overlay.id = "doubleAttackOverlay";
    const modal = document.createElement("div"); modal.id = "doubleAttackWindow"; modal.className = "modalWindow attackWindow";
    // Объясняем отказ союзника и даём организатору две кнопки, атаковать в одиночку или отказаться от боя.
    modal.innerHTML = `<div class="moveWindowTitle">Союзник отказался</div><p>Бой не начался. Вы можете атаковать выбранным отрядом самостоятельно или отменить атаку.</p><div class="doubleAttackActions"><button class="gameModalButton" id="doubleSolo">Атаковать самому</button><button class="gameModalButton gameModalButtonSecondary" id="doubleCancel">Отменить атаку</button></div>`;
    // Внутри окна останавливаем распространение щелчка. При щелчке мимо окна закрываем предложение и вызываем
    // отмену. Обе функции меняют экран без возвращаемого значения.
    modal.addEventListener("click", event => event.stopPropagation()); overlay.addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
    document.body.append(overlay, modal);
    // При выборе одиночной атаки убираем предложение и запускаем переданное действие onSolo. Возвращать значение не
    // нужно.
    modal.querySelector("#doubleSolo").addEventListener("click", () => { overlay.remove(); modal.remove(); onSolo?.(info.organizerRequest, actorID); });
    // При отказе от атаки закрываем окно и вызываем действие отмены. Значение не возвращаем.
    modal.querySelector("#doubleCancel").addEventListener("click", () => { overlay.remove(); modal.remove(); onCancel?.(); });
}

// При выходе из боя отменяет отложенные обновления и удаляет окно вместе с затемнением. Значение не возвращает.
export function closeBattleWindow() {
    // Закрытие боя отменяет отложенные автоброски. Иначе после выхода мог бы уйти запоздалый приказ.
    for (const timer of autoBattleRollTimers.values()) clearTimeout(timer);
    autoBattleRollTimers.clear();
    // Останавливаем также отметки попаданий, показ итогов и выстрела вслед. Таймер старого боя не должен
    // затронуть следующее окно.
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

// Когда бой закончен, убирает кубики с экрана и планирует закрытие именно этого боя. Значение не возвращает.
function finishCompletedBattle(battleID) {
    // За время ожидания мог начаться другой бой. Закрываем только прежний и не запускаем уход кубиков дважды.
    const modal = document.getElementById("battleWindow");
    if (!modal || modal.dataset.battleId !== String(battleID)) return;
    if (modal.dataset.battleReturning === "true") return;
    // В dice собираем элементы кубиков открытого окна, чтобы перед закрытием убрать их с поля.
    const dice = [...modal.querySelectorAll(".battleDieCube")];
    // Если кубики ещё видны, сначала даём им покинуть экран.
    if (dice.length) {
        modal.dataset.battleReturning = "true";
        // Высота окна определяет, как далеко нужно сдвинуть кубики, чтобы они полностью скрылись.
        const height = modal.offsetHeight;
        for (const cube of dice) {
            // Направляем кубики защиты вверх, умножив сдвиг на −1. Кубики нападения с множителем 1 уходят вниз.
            const sign = cube.closest(".battleSide-defender") ? -1 : 1;
            // В current запоминаем текущее положение и поворот кубика перед его уходом с экрана.
            const current = cube.style.transform || "";
            cube.animate([
                // Начинаем уход кубика с его текущего положения или с исходной точки. Сначала он полностью виден.
                { transform: current || "translate3d(0,0,0) rotateX(0deg) rotateY(0deg) rotateZ(0deg)", opacity: 1 },
                // Сдвигаем кубик на 62 процента высоты экрана в сторону его владельца, одновременно поворачиваем и делаем
                // прозрачным.
                { transform: `translate3d(0, ${sign * (height * .62)}px, 0) rotateX(180deg) rotateY(-240deg) rotateZ(110deg)`, opacity: 0 }
            ], { duration: 900, easing: "cubic-bezier(.35,.05,.75,.35)", fill: "forwards" });
        }
        battleCompletionTimer = setTimeout(() => finalizeCompletedBattle(battleID), 930);
        return;
    }
    finalizeCompletedBattle(battleID);
}

// После ухода кубиков закрывает окно, очищает автоматические броски и показывает отложенный отчёт полиции.
// Значение не возвращает.
function finalizeCompletedBattle(battleID) {
    // Перед окончательным закрытием ещё раз сверяем номер боя. За время анимации окно могло смениться.
    const modal = document.getElementById("battleWindow");
    if (!modal || modal.dataset.battleId !== String(battleID)) return;
    closeBattleWindow();
    autoBattleRollByBattle.delete(String(battleID));
    // Когда поле освободилось, можно показать отложенный результат проверки полиции.
    if (pendingPoliceTensionReport) {
        // В pending временно сохраняем отложенный отчёт, чтобы показать его после очистки общей переменной.
        const pending = pendingPoliceTensionReport;
        pendingPoliceTensionReport = null;
        showPoliceTensionReport({ ...pending.tension, raid: pending.raid });
    }
}

// При показе раунда возвращает разметку ряда кубиков с результатом сравнения каждой пары.
function renderBattleDice(rolls, opposingRolls = [], role = "attacker", animate = false) {
    // До первого раунда нет значений кубиков. В этом случае оставляем пустую строку для будущих бросков.
    const values = Array.isArray(rolls) ? rolls : [];
    // Возвращаем ряд игровых кубиков для этой стороны. Внутри map для каждого выпавшего значения создаёт разметку
    // одной ячейки с учётом позиции в ряду.
    return `<span class="battleDiceRow battleDiceRow-${role}${values.length ? "" : " battleDiceEmpty"}" aria-label="Кубики: ${values.length}">${values.map((value, index) => {
        // Сравниваем кубики с одинаковыми местами в отсортированных рядах. При равенстве поражения нет.
        const result = Math.max(1, Math.min(6, Number(value) || 1));
        // Кубик проигрывает, только если у соперника на том же месте выпало больше. Равный бросок не считается
        // проигрышем.
        const loses = Number(opposingRolls?.[index]) > Number(value);
        // Крестик появляется после движения, чтобы заранее не выдать результат сравнения.
        const markImage = loses && !animate ? "x_red.png" : "x_no.png";
        // Возвращаем ячейку с гранями кубика и отметкой проигравшего броска. Во время анимации выделение откладывается.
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

// Для защиты от повторной анимации выстрела вслед возвращает ключ результата либо null.
function backshotPresentationKey(battle) {
    // Без кубиков отдельного броска вслед показывать нечего.
    const result = battle?.backshotResult;
    if (!Array.isArray(result?.dice) || !result.dice.length || result.skipped) return null;
    // Выстрел вслед имеет собственный номер показа, иначе повторное обновление боя проиграло бы анимацию ещё раз.
    return `${battle.id}:${battle.rounds?.length ?? 0}:${result.shooterID}:${result.retreatingPlayerID}:${result.dice.join(",")}`;
}

// При выстреле вслед возвращает разметку результата с участниками, броском и последствиями.
function renderBackshotResult(battle, result, animate = false) {
    // Даже при общей атаке отступить мог один участник. Указываем, кто уходит и кто имеет право стрелять.
    if (!result) return "";
    // retreatingName — участник, попросивший об отходе.
    const retreatingName = battleParticipantName(result.retreatingPlayerID);
    // shooterID — участник, который может выстрелить вслед.
    const shooterID = result.shooterID ?? (result.retreatingSide === "attacker"
        ? battle.defender?.playerID ?? battle.targetOwnerBefore
        : battle.attackerID);
    // shooterName — участник, который может выстрелить вслед.
    const shooterName = battleSideName(shooterID, "Стрелявший игрок");
    // Осознанный отказ от выстрела нужно отличать от неудачного броска.
    if (result.skipped) {
        // При пропуске выстрела возвращаем сообщение об этом без показа броска.
        return `<section class="battleBackshotCard battleBackshotSkipped"><strong>Выстрел в спину</strong>
            <p>Первый участник двойной атаки, ${escapeModalText(retreatingName)}, отступил без ответного выстрела.</p></section>`;
    }
    // При выстреле вслед у уходящего нет ответного кубика. Значения от четырёх до шести дают попадания.
    const dice = Array.isArray(result.dice) ? result.dice : [];
    const diceMarkup = dice.map(value => {
        const face = Math.max(1, Math.min(6, Number(value) || 1));
        const hit = face >= 4;
        // Возвращаем ячейку кубика выстрела с отметкой попадания и ориентацией выпавшей грани.
        return `<span class="battleDieSlot battleBackshotDie${animate ? " battleDieRolling" : hit ? " battleBackshotHit" : " battleBackshotMiss"}" data-result="${face}" data-hit="${hit}">
            <span class="battleDieCube"${animate ? "" : ` style="transform: rotateX(${diceFaceRotation(face).x}deg) rotateY(${diceFaceRotation(face).y}deg) rotateZ(${diceFaceRotation(face).z}deg)"`}>
                <img class="battleDieFace battleDieFace-1" src="img/Dice/dice_1.png" alt=""><img class="battleDieFace battleDieFace-2" src="img/Dice/dice_2.png" alt=""><img class="battleDieFace battleDieFace-3" src="img/Dice/dice_3.png" alt=""><img class="battleDieFace battleDieFace-4" src="img/Dice/dice_4.png" alt=""><img class="battleDieFace battleDieFace-5" src="img/Dice/dice_5.png" alt=""><img class="battleDieFace battleDieFace-6" src="img/Dice/dice_6.png" alt="">
            </span><span class="battleBackshotMark" aria-hidden="true">${hit ? "✓" : "×"}</span></span>`;
    }).join("");
    // Показываем отдельно решение стрелять и фактическую потерю людей. Попаданий может быть больше, чем осталось
    // бандитов.
    const summary = !result.shoot ? "Решение: не стрелять в спину."
        : dice.length ? `Попаданий: ${Number(result.hits) || 0} из ${dice.length} · потери бандитов: ${Number(result.losses) || 0}`
            : "Выстрел не произведён · у стороны нет кубиков.";
    const action = !result.shoot ? "не стреляет в спину"
        : dice.length ? "стреляет в спину" : "не может выстрелить";
    // Возвращаем блок с решением о выстреле, участниками, результатом броска и понесёнными потерями.
    return `<section class="battleBackshotCard${animate ? " battleBackshotAnimating" : ""}">
        <strong>${escapeModalText(shooterName)} ${action} · отступает ${escapeModalText(retreatingName)}</strong>
        ${diceMarkup ? `<div class="battleDiceRow battleBackshotDiceRow">${diceMarkup}</div>` : ""}
        <p class="battleBackshotSummary${animate ? " battleBackshotSummaryPending" : ""}">${summary}</p>
    </section>`;
}

// При первом показе выстрела вслед запускает вращение кубиков до полученных значений. Значение не возвращает.
function animateBackshotDice(modal, battle, result) {
    // В dice собираем только ячейки кубиков выстрела вслед. Обычные броски сторон сюда не входят.
    const dice = [...(modal.querySelectorAll(".battleBackshotDiceRow .battleDieSlot") ?? [])];
    // Если выстрела не было, можно сразу перейти к последствиям отступления.
    if (!dice.length) return;
    modal.querySelector(".battleBackshotCard")?.classList.remove("battleBackshotAnimating");
    // Направление полёта показывает, кто стрелял. Для этого сверяем стрелка с расположением сторон на экране.
    const shooterID = Number(result.shooterID ?? (result.retreatingSide === "attacker"
        ? battle.defender?.playerID ?? battle.targetOwnerBefore : battle.attackerID));
    const fromTop = shooterID !== Number(battle.attackerID);
    // У каждого кубика своя конечная ячейка. Закрытие окна не должно задерживать остальные анимации.
    const animations = dice.map((slot, index) => {
        const cube = slot.querySelector(".battleDieCube");
        // rect — положение и размеры элемента на экране.
        const rect = cube?.getBoundingClientRect();
        if (!cube || !rect) return Promise.resolve();
        // Рассчитываем путь от края окна и конечный поворот по уже известному результату.
        const distance = (fromTop ? -(rect.bottom + 12) : window.innerHeight - rect.top + 12) / battleFieldScale();
        const face = diceFaceRotation(Number(slot.dataset.result));
        const end = `rotateX(${face.x}deg) rotateY(${face.y}deg) rotateZ(${face.z}deg)`;
        // Для каждого кубика возвращаем его анимацию, чтобы можно было дождаться всего броска.
        return cube.animate([
            // В первом кадре кубик смещён от цели на всю дистанцию и повёрнут.
            { transform: `translate3d(0, ${distance}px, 0) rotateX(45deg) rotateY(45deg) rotateZ(45deg)` },
            // К 45 процентам времени кубик проходит половину дистанции. Индекс добавляет каждому следующему кубику ещё 35
            // градусов поворота.
            { transform: `translate3d(0, ${distance / 2}px, 0) rotateX(${120 + index * 35}deg) rotateY(-165deg) rotateZ(215deg)`, offset: .45 },
            { transform: end }
        ], { duration: 650, delay: index * 55, easing: "cubic-bezier(.2,.72,.28,1)", fill: "forwards" }).finished.catch(() => undefined);
    });
    Promise.all(animations).then(() => new Promise(resolve => setTimeout(resolve, 600))).then(() => {
        // Когда движение закончилось, отмечаем попадания на ещё открытом экране боя.
        if (!modal.isConnected) return;
        for (const slot of dice) {
            slot.classList.remove("battleDieRolling");
            // Подсвечиваем место броска как попадание или промах по отметке hit.
            slot.classList.add(slot.dataset.hit === "true" ? "battleBackshotHit" : "battleBackshotMiss");
        }
        modal.querySelector(".battleBackshotSummary")?.classList.remove("battleBackshotSummaryPending");
    });
}

// Для подписи участника боя возвращает его имя или запасное обозначение.
function battleParticipantName(playerID) {
    // Номер позволяет подписать участника даже до загрузки его имени.
    return activeGameState?.playersState?.find(player => Number(player.id) === Number(playerID))?.name
        || (Number(playerID) > 0 ? `Игрок ${playerID}` : "Игрок");
}

// Для заголовка стороны возвращает имя игрока, вид полицейского объекта или запасную подпись.
function battleSideName(playerID, fallback) {
    // Участок полиции и департамент могут защищаться без учётной записи игрока. Показываем их названия по
    // служебным кодам.
    const id = Number(playerID);
    if (id === -1) return "Полиция";
    if (id === -2) return "Полицейский департамент";
    return activeGameState?.playersState?.find(player => Number(player.id) === id)?.name
        || (id > 0 ? `Игрок ${id}` : fallback);
}

// При обновлении боя возвращает понятную подпись о текущем ожидании, выборе или результате.
function battlePhaseStatus(battle, currentRound, ready, animateRound, mapChoice) {
    // Выбор места на поле важнее обычной строки ожидания бросков.
    if (mapChoice) return "Выберите территорию для отступления";
    if (battle.status === "await_retreat_confirmation") return `${battleParticipantName(battle.pendingRetreatRequest?.playerID)} решает, отступать ли`;
    // Если отступают от полиции, участникам не нужно ждать решения другого человека.
    if (battle.status === "await_backshot_decision") {
        const shooterID = Number(battle.pendingBackshot?.shooterID);
        const defenderID = Number(battle.defender?.playerID ?? battle.targetOwnerBefore);
        if (battle.pendingBackshot?.retreatingSide === "attacker" && defenderID < 0) return "Полиция автоматически стреляет в спину";
        // Для обычного противника указываем, чьего решения о выстреле сейчас ждёт бой.
        const shooterName = shooterID < 0 ? battleSideName(shooterID, "Полиция")
            : defenderID < 0 ? battleSideName(defenderID, "Полиция") : battleParticipantName(shooterID);
        return `${shooterName} решает, стрелять ли в спину`;
    }
    // У ничьей нет победителя. При другом исходе указываем выигравшую сторону.
    if (battle.status === "complete") {
        if (battle.winner === "draw") return "Бой завершён · ничья";
        return `Бой завершён · ${battle.winner === "attacker" ? "победил атакующий" : "победил защитник"}`;
    }
    // Спасение раненого босса и выход всего отряда требуют разных действий игрока.
    if (battle.status === "await_boss_retreat") return "Босс ранен · выберите территорию для отступления";
    if (battle.status === "await_retreat_destination") return "Выберите территорию для отступления";
    // Во время полёта кубиков не подсказываем, будто уже пора бросать повторно.
    if (animateRound) return "Идёт бой";
    if (battle.status === "await_rolls") {
        // При общем нападении союзники бросают по очереди. Ждать нужно лишь назначенного игрока и защитника.
        const attackerRollerID = Number(battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID);
        // defenderRollerID — номер участника, который бросает кубики.
        const defenderRollerID = Number(battle.defenderID ?? battle.defender?.playerID);
        // expected — требуемое значение для сравнения.
        const expected = [attackerRollerID, defenderRollerID]
            .filter((id, index, ids) => Number.isFinite(id) && id > 0 && ids.indexOf(id) === index);
        // Из тех, кому положено бросить, исключаем уже подтвердивших готовность.
        const waitingFor = expected.find(id => !ready.includes(id));
        if (expected.length === 1 && waitingFor) return `Ждём бросок · ${battleParticipantName(waitingFor)}`;
        // Если ещё никто не готов, ждём обе стороны. После первого ответа называем оставшегося участника.
        if (ready.length === 0 && expected.length > 1) return "Ожидаем броски игроков";
        if (waitingFor) return `Ждём бросок · ${battleParticipantName(waitingFor)}`;
        if (expected.length > 1) return "Ожидаем броски игроков";
        // При автоматической защите не предлагаем игроку искать кнопку полиции.
        if (Number(battle.defender?.playerID) < 0) return "Полиция бросает автоматически";
        return "Броски приняты";
    }
    // Во время броска или применения результатов показываем игроку, что бой ещё идёт.
    if (["rolling", "resolving", "fighting", "resolving_retreat"].includes(battle.status)) return "Идёт бой";
    // Пока идёт промежуточный расчёт, не предлагаем действие, которое сервер ещё не примет.
    return "Бой продолжается";
}

// При показе численности возвращает количество бойцов, исключая отступивших союзников.
function countSideUnits(side) {
    // У общей атаки складываем оставшихся участников. У одиночной стороны достаточно её собственного состава.
    if (Array.isArray(side?.participants)) return side.participants.filter(participant => !participant.retreated)
        .reduce((sum, participant) => sum + (Number(participant.bandits) || 0) + (participant.generals?.length || 0) + Number(Boolean(participant.boss && !participant.bossWounded)), 0);
    // Возвращаем число бандитов и генералов плюс единицу, если босс ещё в бою.
    return (Number(side?.bandits) || 0) + (side?.generals?.length || 0) + Number(Boolean(side?.boss && !side?.bossWounded));
}

// Для обозначения одного вида бойцов возвращает значок с числом и отметками потери или броска.
function battleUnitBadge(type, value, color, lost = false, roller = false, playerID = "") {
    // Нулевое количество не занимает места в строке фигур. Для потерь используем приглушённый цвет.
    const count = Number(value) || 0;
    if (count <= 0) return "";
    const fill = lost ? "#999999" : color;
    // В общей атаке метка владельца нужна, чтобы при попадании сдвинуть фишку нужного союзника.
    const ownerAttribute = playerID === "" ? "" : ` data-player-id="${playerID}"`;
    if (type === "bandits") {
        // Большую группу показываем одним кружком. Для трёхзначного числа ограничиваем длину подписи, сохраняя
        // исходную численность.
        const label = count > 99 ? "99+" : count;
        // hex — цвет в шестнадцатеричной записи.
        const hex = fill.match(/^#([\da-f]{6})$/i)?.[1];
        // Подбираем контраст цифры к цвету игрока, чтобы количество читалось и на тёмных фишках.
        const rgb = hex ? [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)) : [120, 120, 120];
        // Яркость считаем с весами 299, 587 и 114 для красного, зелёного и синего. На тёмном фоне ниже 128 выбираем
        // белый текст, иначе чёрный.
        const textFill = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 128 ? "white" : "black";
        // Возвращаем значок бандитов с цветом отряда и числом фигур. Дополнительные классы обозначают потери и того, кто
        // бросает сейчас.
        return `<svg class="battleUnitBadge battleUnitBadge-bandits${lost ? " battleUnitBadge-lost" : ""}${roller ? " battleUnitBadge-roller" : ""}"${ownerAttribute} viewBox="0 0 36 36" role="img" aria-label="Бандиты: ${count}" style="--unit-color:${fill}"><circle cx="18" cy="18" r="15.5" fill="${fill}" stroke="black" stroke-width="2"/><text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="${textFill}" font-size="${label.length > 2 ? 9 : 12}" font-family="Arial, sans-serif" font-weight="700">${label}</text></svg>`;
    }
    // Каждого командира отмечаем своей фигурой. По форме можно различить босса и генерала.
    const icons = Array.from({ length: count }, () => {
        const shape = type === "general"
            ? `<circle cx="18" cy="18" r="16" fill="#f2eddb" stroke="black" stroke-width="2"/><polygon points="18,4 30,11 30,25 18,32 6,25 6,11" fill="${fill}" stroke="black" stroke-width="1.5"/><text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="white" font-size="14" font-family="Arial, sans-serif">G</text>`
            : `<polygon points="18,1 33,9.5 33,26.5 18,35 3,26.5 3,9.5" fill="${fill}" stroke="black" stroke-width="2"/><circle cx="18" cy="18" r="10.5" fill="#f2eddb" stroke="black" stroke-width="1.5"/><text x="18" y="18" text-anchor="middle" dominant-baseline="central" fill="black" font-size="14" font-family="Arial, sans-serif">B</text>`;
        // Возвращаем значок командира с цветом, типом фигуры и отметками его состояния.
        return `<svg class="battleUnitBadge battleUnitBadge-${type}${lost ? " battleUnitBadge-lost" : ""}${roller ? " battleUnitBadge-roller" : ""}"${ownerAttribute} viewBox="0 0 36 36" role="img" aria-label="${type === "general" ? "Генерал" : "Босс"}" style="--unit-color:${fill}">${shape}</svg>`;
    }).join("");
    // Готовые значки используются и для живых фигур, и для выбывших.
    return icons;
}

// Для строки отряда возвращает разметку значков бандитов, генералов и босса.
function battleForceBadges(bandits, generals, boss, color, lost = false, roller = false, playerID = "") {
    // Группируем виды войск в одном порядке, чтобы легче было сравнить соперников.
    return `<div class="battleForceBadges">${battleUnitBadge("bandits", bandits, color, lost, roller, playerID)}${battleUnitBadge("general", generals, color, lost, roller, playerID)}${battleUnitBadge("boss", boss, color, lost, roller, playerID)}</div>`;
}

// При подготовке подсветки возвращает набор номеров игроков, связанных с броском на текущем этапе боя.
function battleRollerIDs(battle, currentRound, animateRound) {
    // Определяем того, кто бросает за нападающих. В общем отряде его роль может перейти союзнику.
    const attackerRollerID = Number(animateRound
        ? currentRound?.attackerRollerID ?? battle.nextAttackerRollerID ?? battle.attackerID
        : battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID);
    // При показе результата выделяем тех, кто бросал. После завершения этой стадии подсветка готовности не нужна.
    const defenderRollerID = Number(battle.defenderID ?? battle.defender?.playerID);
    if (animateRound) return new Set([attackerRollerID, defenderRollerID].filter(id => id > 0));
    if (battle.status !== "await_rolls") return new Set();
    // До броска отмечаем участников, которые ещё не ответили. Уже готовый игрок не должен бросать повторно.
    const expected = [...new Set([attackerRollerID, defenderRollerID].filter(id => id > 0))];
    const ready = new Set((battle.rollReadyPlayers ?? []).map(Number));
    return new Set(expected.filter(id => !ready.has(id)));
}

// При обновлении окна возвращает разметку состава стороны и её потерь с разбивкой по союзникам.
function battleSideStats(item, battle, currentRound, animateRound = false) {
    // Для союзников показываем личный вклад каждого, хотя они составляют одну сторону.
    const isDoubleAttack = item.role === "attacker" && battle.isDoubleAttack;
    // rollerIDs — номера бросающих для подсветки.
    const rollerIDs = battleRollerIDs(battle, currentRound, animateRound);
    // participants — отряды участников совместной атаки.
    const participants = isDoubleAttack ? (item.side?.participants ?? []) : [];
    // Отступившие остаются в истории потерь. Их силы больше не входят в действующую армию.
    const liveParticipants = participants.filter(participant => !participant.retreated);
    // sideColor — цвет стороны для обозначения войск.
    const sideColor = activeGameState?.playersState?.find(player => Number(player.id) === Number(item.id))?.color || "#b89b65";
    // Если готовой сводки нет, восстанавливаем потери выбранной стороны по сохранённым раундам.
    const rounds = battle.rounds ?? (currentRound ? [currentRound] : []);
    // Для подсчёта потерь возвращает из раунда потери именно той стороны, которую сейчас рисуем.
    const lossesForRound = round => item.role === "defender" ? round.defenderLosses : round.attackerLosses;
    const computedLossTotals = rounds.reduce((sum, round) => {
        const loss = lossesForRound(round);
        sum.bandits += Number(loss?.bandits) || 0;
        sum.generals += loss?.generals?.length || 0;
        sum.boss ||= Boolean(loss?.boss);
        // Накопленное число понадобится на следующем шаге подсчёта.
        return sum;
    }, { bandits: 0, generals: 0, boss: false });
    // У двух союзников могут совпадать номера фигур. Личные потери различаем по владельцу.
    const computedLossesByPlayer = new Map();
    for (const round of rounds) {
        for (const loss of lossesForRound(round)?.byPlayer ?? []) {
            const playerID = Number(loss.playerID);
            // Добавляем потери очередного раунда к уже понесённым этим игроком.
            const aggregate = computedLossesByPlayer.get(playerID) ?? { playerID, bandits: 0, generals: 0, boss: false };
            aggregate.bandits += Number(loss.bandits) || 0;
            aggregate.generals += loss.generals?.length || 0;
            aggregate.boss ||= Boolean(loss.boss);
            computedLossesByPlayer.set(playerID, aggregate);
        }
    }
    // При наличии итогов сервера используем их. Клиенту может быть доступен лишь последний раунд.
    const lossTotals = battle.totalLosses?.[item.role] ?? {
        ...computedLossTotals,
        byPlayer: [...computedLossesByPlayer.values()]
    };

    // Действующие силы и потери выводятся раздельно, чтобы можно было показать переход фигур из одной группы в
    // другую.
    let activeMarkup;
    let lossesMarkup;
    if (isDoubleAttack) {
        // Для значков союзника возвращает его игровой цвет или запасной цвет.
        const participantColor = participant => activeGameState?.playersState?.find(player => Number(player.id) === Number(participant.playerID))?.color || sideColor;
        // Цвет принадлежит конкретному союзнику. У общей атаки на экране остаются различимы обе армии.
        const bandits = liveParticipants.map(participant => battleUnitBadge("bandits", (Number(participant.bandits) || 0) + (animateRound ? Number((currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID))?.bandits) || 0 : 0), participantColor(participant), false, rollerIDs.has(Number(participant.playerID)), participant.playerID)).join("");
        const generals = liveParticipants.map(participant => battleUnitBadge("general", (participant.generals?.length || 0) + (animateRound ? (currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID))?.generals?.length || 0 : 0), participantColor(participant), false, rollerIDs.has(Number(participant.playerID)), participant.playerID)).join("");
        const bosses = liveParticipants.map(participant => {
            // Учитываем текущие попадания при показе перехода босса в потери.
            const currentLoss = (currentRound?.attackerLosses?.byPlayer ?? []).find(loss => Number(loss.playerID) === Number(participant.playerID));
            // В count оставляем единицу за босса на время показа ранения. В остальных случаях смотрим, есть ли босс или
            // отметка его ранения.
            const count = animateRound && currentLoss?.boss ? 1 : Number(Boolean(participant.boss || participant.bossWounded));
            return battleUnitBadge("boss", count, participantColor(participant), Boolean(participant.bossWounded && !animateRound), rollerIDs.has(Number(participant.playerID)), participant.playerID);
        }).join("");
        activeMarkup = `<div class="battleForceBadges">${bandits}${generals}${bosses}</div>`;

        // Для каждого игрока готовим собственное место для утраченных фигур, даже если до этого он никого не терял.
        const lossesByPlayer = new Map(participants.map(participant => [Number(participant.playerID), { bandits: 0, generals: 0, boss: false }]));
        for (const loss of lossTotals.byPlayer ?? []) {
            // aggregate — сумма потерь этого игрока за несколько раундов.
            const aggregate = lossesByPlayer.get(Number(loss.playerID));
            // Не приписываем участнику потери неизвестного владельца.
            if (!aggregate) continue;
            aggregate.bandits = Number(loss.bandits) || 0;
            aggregate.generals = Number(loss.generals) || 0;
            aggregate.boss = Boolean(loss.boss);
        }
        lossesMarkup = `<div class="battleLossPair">${participants.slice(0, 2).map(participant => {
            // Рядом с потерями показываем имя, чтобы было видно, кто из союзников понёс урон в этом раунде.
            const loss = lossesByPlayer.get(Number(participant.playerID));
            const name = battleParticipantName(participant.playerID);
            const currentLoss = (currentRound?.attackerLosses?.byPlayer ?? []).find(entry => Number(entry.playerID) === Number(participant.playerID));
            // В shownLoss временно убираем из видимых потерь тех, чьи фишки ещё движутся в этом раунде.
            const shownLoss = animateRound ? {
                bandits: Math.max(0, loss.bandits - (Number(currentLoss?.bandits) || 0)),
                generals: Math.max(0, loss.generals - (currentLoss?.generals?.length || 0)),
                boss: loss.boss && !currentLoss?.boss
            // Если показывать прежние потери уже не надо, используем полные данные loss.
            } : loss;
            // Возвращаем отдельную строку потерь союзника. Номер игрока на строке нужен, чтобы анимация попала в нужную
            // часть окна.
            return `<div class="battleLossPlayer" data-player-id="${participant.playerID}"><span>${name}</span>${battleForceBadges(shownLoss.bandits, shownLoss.generals, 0, "#999999", true, false, participant.playerID)}</div>`;
        }).join("")}</div>`;
    // Когда у стороны один игрок, все её потери относятся к нему. Разбивка на группы больше не нужна.
    } else {
        const side = item.side ?? {};
        const roundLoss = item.role === "defender" ? currentRound?.defenderLosses : currentRound?.attackerLosses;
        activeMarkup = battleForceBadges(
            // Пока потери только показываются, временно прибавляем к остаткам бандитов погибших в этом раунде.
            (Number(side.bandits) || 0) + (animateRound ? Number(roundLoss?.bandits) || 0 : 0),
            // Так же восстанавливаем на экране число генералов до текущего раунда.
            (side.generals?.length || 0) + (animateRound ? roundLoss?.generals?.length || 0 : 0),
            animateRound && roundLoss?.boss ? 1 : Number(Boolean(side.boss || side.bossWounded)),
            sideColor,
            Boolean(side.bossWounded && !animateRound),
            // Отмечаем, должен ли значок игрока выделяться как значок бросающего.
            rollerIDs.has(Number(item.id)),
            // Передаём номер игрока для связи значка с конкретным участником.
            item.id
        );
        lossesMarkup = battleForceBadges(
            // Из общих потерь вычитаем бандитов, анимация которых ещё идёт. Меньше нуля не показываем.
            Math.max(0, lossTotals.bandits - (animateRound ? Number(roundLoss?.bandits) || 0 : 0)),
            // Из числа выбывших генералов аналогично исключаем потери незаконченной анимации.
            Math.max(0, lossTotals.generals - (animateRound ? roundLoss?.generals?.length || 0 : 0)),
            // Для этой группы значков отдельно босса не рисуем.
            0,
            "#999999",
            // Включаем оформление потерянных фигур.
            true
        );
    }

    // Возвращаем две группы показателей, оставшийся отряд и его потери. Общую численность дополнительно запоминаем
    // на элементе.
    return `<div class="battleStats" data-total-units="${countSideUnits(item.side)}"><div class="battleStatsActive"><div class="battleStatCaption">Активны</div>${activeMarkup}</div><div class="battleStatsRule"></div><div class="battleStatsLost"><div class="battleStatCaption">Потери</div>${lossesMarkup}</div></div>`;
}


// Перед отображением броска возвращает число кубиков за бандитов и командиров с общим пределом в пять.
function displayBattleDiceCount(side) {
    // До первого броска показываем ожидаемое количество кубиков. Пороги по бандитам совпадают с расчётом боя на
    // сервере.
    const bandits = Number(side?.bandits) || 0;
    // В base считаем кубики за бандитов. За 1–5 даём один, за 6–10 два, за 11–20 три, за большее число четыре.
    const base = bandits <= 0 ? 0 : bandits <= 5 ? 1 : bandits <= 10 ? 2 : bandits <= 20 ? 3 : 4;
    // На экране добавляем по кубику за каждого командира, сохраняя тот же предел в пять, что и на сервере.
    return Math.min(5, base + (side?.generals?.length || 0) + Number(side?.bossCount ?? Boolean(side?.boss)));
}

// После раунда возвращает отдельные записи о потерях защитника и каждого нападающего.
function currentBattleLossEvents(battle, currentRound) {
    // Составляем список перемещений фигур за последний раунд. Прошлые потери не должны проигрываться снова.
    const events = [];
    const defenderLoss = currentRound?.defenderLosses;
    if (defenderLoss) events.push({ role: "defender", playerID: battle.defenderID, loss: defenderLoss });
    // Для совместного нападения каждое попадание связываем с потерявшим фигуру союзником.
    const attackerLoss = currentRound?.attackerLosses;
    if (battle.isDoubleAttack) {
        for (const loss of attackerLoss?.byPlayer ?? []) events.push({ role: "attacker", playerID: loss.playerID, loss });
    // При одиночной атаке у всех её выбывших фигур один хозяин.
    } else if (attackerLoss) {
        events.push({ role: "attacker", playerID: battle.attackerID, loss: attackerLoss });
    }
    // По этому списку экран сможет показать потери обеих сторон одновременно.
    return events;
}

// При потере бойцов перемещает копию фишки к месту потерь. Возвращает обещание завершения и убирает копию.
function animateBattleTokenTransfer(source, target, label, delay = 0) {
    // Для полёта нужны видимые места старта и назначения. Если окно успело закрыться, движение уже не нужно.
    if (!source || !target) return Promise.resolve();
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    // Двигаем копию фишки, чтобы исходная строка не меняла размер. Число на копии обозначает ушедших.
    const token = source.cloneNode(true);
    const text = token.querySelector("text");
    if (text && label !== undefined) text.textContent = String(label);
    token.classList.remove("battleUnitBadge-roller");
    // Закрепляем копию значка поверх окна точно на месте оригинала. Её перемещение не должно сдвигать другие фигуры.
    Object.assign(token.style, {
        position: "fixed", zIndex: "12000", left: `${sourceRect.left}px`, top: `${sourceRect.top}px`,
        width: `${sourceRect.width}px`, height: `${sourceRect.height}px`, margin: "0", pointerEvents: "none"
    });
    document.body.append(token);
    // У первой и второй фишки берём горизонтальные координаты их центров. Разность даёт расстояние движения по
    // горизонтали.
    const dx = targetRect.left + targetRect.width / 2 - (sourceRect.left + sourceRect.width / 2);
    // Для dy вычитаем высоту центра начальной фишки из высоты центра конечной. Знак определяет направление.
    const dy = targetRect.top + targetRect.height / 2 - (sourceRect.top + sourceRect.height / 2);
    // Из разницы положений получаем путь от состава отряда к его потерям.
    const animation = token.animate([
        { transform: "translate3d(0,0,0)", filter: "grayscale(0)" },
        { transform: `translate3d(${dx}px,${dy}px,0)`, filter: "grayscale(1)" }
    ], { duration: 720, delay, easing: "cubic-bezier(.2,.72,.28,1)", fill: "forwards" });
    // После завершения или отмены анимации временная фишка больше не нужна.
    return animation.finished.catch(() => undefined).finally(() => token.remove());
}

// По итогам сравнения кубиков показывает потерянные фигуры и дожидается окончания их перемещения. После
// завершения не передаёт вызывающему коду отдельного результата.
async function animateBattleLosses(modal, battle, currentRound, localPlayerIDs) {
    // Обычные потери показываем движением значков, а последствия ранения босса требуют отдельного уведомления.
    const events = currentBattleLossEvents(battle, currentRound);
    // transfers — движения, которые должны закончиться перед следующим шагом.
    const transfers = [];
    const bossDamage = [];
    // У каждой потери есть сторона и владелец. В общей атаке важно сообщить о ранении нужному игроку.
    for (const event of events) {
        const { role, playerID, loss } = event;
        if (role === "attacker" && battle.isDoubleAttack && loss.boss) bossDamage.push(Number(playerID));
        else if (role === "defender" && loss.boss) bossDamage.push(Number(battle.defenderID));
        // При перерисовке боя нужная строка могла исчезнуть. Тогда можно пропустить её анимацию.
        const side = modal.querySelector(`.battleSide-${role}`);
        if (!side) continue;
        // При общей атаке и исходный значок, и место в потерях должны принадлежать одному союзнику.
        const isDoubleParticipant = role === "attacker" && battle.isDoubleAttack;
        const ownerSelector = isDoubleParticipant ? `[data-player-id="${Number(playerID)}"]` : "";
        const lossGroup = isDoubleParticipant
            ? side.querySelector(`.battleStatsLost .battleLossPlayer${ownerSelector} .battleForceBadges`)
            : side.querySelector(".battleStatsLost > .battleForceBadges");
        // Если итоговая группа не показана, фишке некуда перемещаться.
        if (!lossGroup) continue;

        // Потерю нескольких бандитов показываем одним значком с их числом.
        const banditCount = Number(loss.bandits) || 0;
        if (banditCount > 0) {
            // В source ищем значок нужного вида бойцов среди ещё активных фигур. Отсюда начнётся движение.
            const source = side.querySelector(`.battleStatsActive .battleUnitBadge-bandits${ownerSelector}`);
            // transfer — перемещение фишки в область потерь.
            const transfer = animateBattleTokenTransfer(source, lossGroup, banditCount);
            if (source && transfer) transfers.push(transfer);
        }
        // Генералов показываем по одному, чтобы число анимированных командиров совпало с числом выбывших.
        const generalCount = loss.generals?.length || 0;
        if (generalCount > 0) {
            const sources = [...side.querySelectorAll(`.battleStatsActive .battleUnitBadge-general${ownerSelector}`)].slice(0, generalCount);
            sources.forEach((source, index) => transfers.push(animateBattleTokenTransfer(source, lossGroup, undefined, index * 100)));
        }
    }
    // Сначала даём долететь всем потерянным фигурам. Только затем показываем последствия для боссов этого
    // устройства.
    await Promise.all(transfers);
    renderFinalBattleStats(modal, battle, currentRound);
    // eligibleBossDamage — участники, которых учитываем при проверке.
    const eligibleBossDamage = [...new Set(bossDamage)].filter(playerID => localPlayerIDs.has(playerID));
    if (eligibleBossDamage.length) showBattleBossDamageNotice(eligibleBossDamage, battle);
}

// После анимации заменяет промежуточные цифры окончательным составом и потерями. Значение не возвращает.
function renderFinalBattleStats(modal, battle, currentRound) {
    // Обновляем обе стороны по одному результату раунда, даже если потери есть лишь у одной.
    for (const role of ["defender", "attacker"]) {
        const sideNode = modal.querySelector(`.battleSide-${role}`);
        if (!sideNode) continue;
        // Для итоговой строки нужны владелец и оставшийся состав именно этой стороны.
        const isAttacker = role === "attacker";
        const id = Number(isAttacker ? battle.attackerID : battle.defenderID);
        const side = isAttacker ? battle.attacker : battle.defender;
        // Меняем только показатели отряда, не закрывая всё окно боя.
        const stats = sideNode.querySelector(".battleStats");
        if (stats) stats.outerHTML = battleSideStats({ role, id, side }, battle, currentRound, false);
    }
}

// При ранении босса показывает соответствующее уведомление для игроков устройства. Значение не возвращает.
function showBattleBossDamageNotice(playerIDs, battle) {
    // В уведомлении о ранении связываем имя игрока с остатком жизней его собственного босса.
    const playerNames = playerIDs.map(playerID => battleParticipantName(playerID));
    const lifes = playerIDs.map(playerID => {
        // Если атакуют двое, общее здоровье стороны не заменяет личного запаса конкретного босса.
        const side = Number(battle.defenderID) === playerID
            ? battle.defender
            : battle.attacker?.participants?.find(participant => Number(participant.playerID) === playerID) ?? battle.attacker;
        return Number(side?.bossLife) || 0;
    });
    document.getElementById("battleBossDamageNotice")?.remove();
    // Выводим предупреждение отдельно от числа выбывших бандитов, поскольку раненому может потребоваться убежище.
    const notice = document.createElement("div");
    notice.id = "battleBossDamageNotice";
    notice.setAttribute("role", "status");
    notice.textContent = playerIDs.map((playerID, index) => `${playerNames[index]}: ваш босс получил урон · осталось жизней: ${lifes[index]}`).join("\n");
    // Размещаем сообщение о ранении поверх остальных элементов боя.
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

// Во время раунда показывает бросок, сравнение кубиков и последствия для отрядов. Значение не возвращает.
function animateBattleDice(modal, battle, currentRound, localPlayerIDs) {
    // На широком экране кубики остаются в пределах центрального поля боя.
    const arena = modal.getBoundingClientRect();
    const viewportWidth = arena.width;
    const viewportHeight = window.innerHeight;
    // В dice будем складывать сведения о положении кубиков и их поворотах, чтобы затем запустить анимацию.
    const dice = [];
    // Для каждой стороны используем свою половину поля бросков.
    for (const role of ["defender", "attacker"]) {
        const row = modal.querySelector(`.battleSide-${role} .battleDiceRow`);
        if (!row) continue;
        // Запоминаем уже занятые точки, чтобы кубики не скрывали значения друг друга.
        const landedPoints = [];
        for (const [index, slot] of [...row.querySelectorAll(".battleDieSlot")].entries()) {
            const cube = slot.querySelector(".battleDieCube");
            if (!cube) continue;
            // За начало отсчёта берём середину места кубика в строке результатов.
            const bounds = slot.getBoundingClientRect();
            const centerX = bounds.left + bounds.width / 2;
            const centerY = bounds.top + bounds.height / 2;
            // Разделяем области приземления верхней и нижней стороны.
            const arenaTop = arena.top + arena.height * (role === "defender" ? .1 : .6);
            const arenaBottom = arena.top + arena.height * (role === "defender" ? .4 : .9);
            // Ищем достаточно свободное место. Ограничиваем поиск пятьюдесятью попытками, чтобы он закончился и на тесном
            // экране.
            let landing = { x: arena.left + viewportWidth / 2, y: (arenaTop + arenaBottom) / 2 };
            // attempt — номер попытки при ограниченном переборе.
            for (let attempt = 0; attempt < 50; attempt += 1) {
                // В landing запоминаем случайную точку посадки внутри арены. По бокам оставляем по 10 процентов ширины окна.
                landing = { x: arena.left + viewportWidth * (.1 + Math.random() * .8), y: arenaTop + Math.random() * (arenaBottom - arenaTop) };
                // Для каждой прежней точки функция возвращает, больше ли сумма расстояний по осям двух ширин кубика. Если да для
                // всех, место подходит и поиск закончен.
                if (landedPoints.every(point => Math.abs(landing.x - point.x) + Math.abs(landing.y - point.y) > bounds.width * 2)) break;
            }
            landedPoints.push(landing);
            // Разница между точкой на поле и местом в строке определяет горизонтальный и вертикальный сдвиг.
            const landingX = landing.x;
            const landingY = landing.y;
            // dx — сдвиг между центрами двух элементов.
            const scale = battleFieldScale();
            const dx = (landingX - centerX) / scale;
            const dy = (landingY - centerY) / scale;
            // Кубики соперников летят с противоположных краёв. Уже по направлению видно, чей это бросок.
            const startX = (arena.left + viewportWidth * 0.5 - centerX) / scale;
            const startPointY = role === "defender" ? -bounds.height : viewportHeight + bounds.height;
            const startY = (startPointY - centerY) / scale;
            // У каждого кубика своё вращение. Случайные углы влияют только на вид полёта.
            const spinX = Math.random() * 360 - 180;
            const spinY = Math.random() * 360 - 180;
            const spinZ = Math.random() * 360 - 180;
            // В end получаем углы поворота, при которых будет видна выпавшая на сервере грань.
            const end = diceFaceRotation(Number(slot.dataset.result));
            // В точке остановки поворачиваем к игроку грань из сообщения сервера.
            const landingTransform = `translate3d(${dx}px, ${dy}px, 0)`;
            const finalRotation = `rotateX(${end.x}deg) rotateY(${end.y}deg) rotateZ(${end.z}deg)`;
            // Между вылетом и приземлением задаём промежуточное положение, чтобы показать движение по дуге.
            const startTransform = `translate3d(${startX}px, ${startY}px, 0) rotateX(45deg) rotateY(45deg) rotateZ(45deg)`;
            // middleTransform — положение и поворот на одном из этапов анимации.
            const middleTransform = `translate3d(${startX + dx / 2}px, ${startY + dy / 2}px, 0) rotateX(${spinX}deg) rotateY(${spinY}deg) rotateZ(${spinZ}deg)`;
            cube.style.transform = startTransform;
            dice.push({ cube, landingTransform, finalRotation, startTransform, middleTransform, dx, dy });
        }
    }
    modal.classList.add("battleAnimating");
    // Запускаем разлёт всех кубиков одного раунда вместе, иначе сравнивать пары было бы трудно.
    const scatterAnimations = dice.map(item => item.cube.animate([
        { transform: item.startTransform },
        { transform: item.middleTransform }
    ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined));
    modal.classList.remove("battleWindowRollingIn");
    // Ждём, пока все кубики разлетятся по полю. Следующий шаг начнётся после последнего из них.
    Promise.all(scatterAnimations)
        .then(() => Promise.all(dice.map(item => item.cube.animate([
            { transform: item.middleTransform },
            // Соединяем перемещение в точку посадки с поворотом на выпавшую грань.
            { transform: `${item.landingTransform} ${item.finalRotation}` }
        ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined))))
        .then(() => new Promise(resolve => window.setTimeout(resolve, 1000)))
        .then(() => {
            // Пока кубики летели, мог открыться новый раунд. Старое движение не должно изменить его результат.
            if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return [];
            return dice.map(item => item.cube.animate([
                // Сначала сохраняем конечное положение и видимую грань броска.
                { transform: `${item.landingTransform} ${item.finalRotation}`, offset: 0 },
                // В середине движения оставляем половину смещения по горизонтали и вертикали.
                { transform: `translate3d(${item.dx * .5}px, ${item.dy * .5}px, 0) ${item.finalRotation}`, offset: .5 },
                { transform: `translate3d(0, 0, 0) ${item.finalRotation}`, offset: 1 }
            ], { duration: 200, easing: "linear", fill: "forwards" }).finished.catch(() => undefined));
        })
        .then(gatherAnimations => Promise.all(gatherAnimations)).then(async () => {
        // Оставляем короткую паузу для чтения значений и проверяем, что окно всё ещё относится к этому броску.
        if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return;
        await new Promise(resolve => window.setTimeout(resolve, 200));
        if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return;
        // Когда кубики вернулись, отмечаем результат в каждой ячейке. Значение обработчика не используется.
        modal.querySelectorAll(".battleDieSlot").forEach(slot => {
            slot.classList.remove("battleDieRolling");
            // После возврата помечаем проигравшие кубики, чтобы было видно, откуда взялись потери.
            if (slot.dataset.loses === "true") slot.querySelector(".battleDieMark").src = "img/Dice/x_red.png";
        });
        modal.classList.remove("battleAnimating");
        // Даём рассмотреть сравнение до перемещения фигур в потери.
        await new Promise(resolve => window.setTimeout(resolve, 450));
        if (!modal.isConnected || modal.dataset.battlePresentation !== "true") return;
        await animateBattleLosses(modal, battle, currentRound, localPlayerIDs);
    });
}

// Перед следующим броском отправляет кубики за край поля и возвращает обещание завершения всех движений.
function animateBattleDiceOut(modal) {
    // Если боя на экране уже нет, следующий шаг может продолжаться без ожидания движения.
    if (!modal) return Promise.resolve();
    // animations — движения, которые должны закончиться перед следующим шагом.
    const animations = [];
    // Убираем кубики каждой стороны в свою сторону экрана перед новым броском.
    for (const role of ["attacker", "defender"]) {
        const row = modal.querySelector(`.battleSide-${role} .battleDiceRow`);
        for (const slot of row?.querySelectorAll(".battleDieSlot") ?? []) {
            // Вычисляем центр реальной ячейки, поскольку положение рядов меняется вместе с размером армий.
            const bounds = slot.getBoundingClientRect();
            const centerX = bounds.left + bounds.width / 2;
            const centerY = bounds.top + bounds.height / 2;
            // Из координат цели вычитаем исходный центр. Это расстояние нужно пройти до края окна.
            const targetX = window.innerWidth / 2;
            const targetY = role === "defender" ? -bounds.height : window.innerHeight + bounds.height;
            const scale = battleFieldScale();
            const dx = (targetX - centerX) / scale;
            const dy = (targetY - centerY) / scale;
            // Собираем движения в одну группу, чтобы следующий бросок дождался последнего кубика.
            const move = slot.animate([
                { transform: "translate3d(0,0,0)" },
                { transform: `translate3d(${dx}px,${dy}px,0)` }
            ], { duration: 320, easing: "ease-in", fill: "forwards" });
            animations.push(move.finished.catch(() => undefined));
        }
    }
    // После ухода всех кубиков экран готов к показу нового раунда.
    return Promise.all(animations);
}

// При запросе броска ждёт ухода старых кубиков и передаёт готовность игрока серверу. Значение не возвращает.
function rollBattleAfterDiceReturn(modal, battle, playerID) {
    // Автобросок и щелчок могут сработать почти одновременно. У каждого игрока принимаем одно нажатие.
    const submitted = new Set((modal?.dataset.battleRollRequests ?? "").split(",").filter(Boolean));
    if (submitted.has(String(playerID))) return;
    submitted.add(String(playerID));
    // До отправки отмечаем готовность на самом окне и блокируем повторный щелчок.
    if (modal) {
        modal.dataset.battleRollRequests = [...submitted].join(",");
        // В button ищем кнопку броска именно этого игрока, чтобы исключить повторное нажатие.
        const button = modal.querySelector(`.battleRollButton[data-player-id="${playerID}"]`);
        if (button) button.disabled = true;
    }
    // Повторно используем уже начатый уход кубиков, чтобы не запускать две анимации для одного ряда.
    const exitAnimation = modal?._battleDiceOutPromise ?? (modal ? (modal._battleDiceOutPromise = animateBattleDiceOut(modal)) : Promise.resolve());
    exitAnimation.finally(() => {
        if (requestBattleRoll(battle, playerID) || !modal) return;
        modal.dataset.battleRollRequests = modal.dataset.battleRollRequests.split(",")
            .filter(id => id !== String(playerID)).join(",");
        const button = modal.querySelector(`.battleRollButton[data-player-id="${playerID}"]`);
        if (button) {
            button.disabled = false;
            button.textContent = "Нет связи. Повторить бросок";
        }
    });
}

// Для остановки кубика нужной гранью к зрителю возвращает углы поворота по трём осям.
function diceFaceRotation(value) {
    // Для каждой из шести граней нужен свой поворот куба. Так результат сервера оказывается лицом к игроку.
    return ({ 1: { x: 0, y: 0, z: 0 }, 2: { x: 0, y: -90, z: 0 }, 3: { x: -90, y: 0, z: 0 },
        4: { x: 90, y: 0, z: 0 }, 5: { x: 0, y: 90, z: 0 }, 6: { x: 180, y: 0, z: 0 } })[value] ?? { x: 0, y: 0, z: 0 };
}

// При перерисовке боя возвращает признак автоматического броска указанного игрока в этом бою.
function getAutoBattleRoll(battleID, playerID) {
    // Автобросок зависит одновременно от участника и боя. Сосед за тем же экраном сохраняет свой выбор.
    return autoBattleRollByBattle.get(String(battleID))?.has(Number(playerID)) ?? false;
}

// По переключателю запоминает выбор автоматического броска отдельно для игрока и боя. Значение не возвращает.
function setAutoBattleRoll(battleID, playerID, enabled) {
    // Меняем предпочтение одного игрока, не трогая остальных участников этого боя.
    const key = String(battleID);
    const choices = autoBattleRollByBattle.get(key) ?? new Set();
    if (enabled) choices.add(Number(playerID));
    else choices.delete(Number(playerID));
    // Если автобросок выключен у всех, запись о нём больше не понадобится.
    if (choices.size) autoBattleRollByBattle.set(key, choices);
    else autoBattleRollByBattle.delete(key);
}

// Оставляем под боем столько же места, сколько занимает верхняя панель.
function battleFieldScale() {
    const bar = document.getElementById("deviceTopBar");
    const gap = bar?.getBoundingClientRect().bottom || 0;
    return Math.max(0, Math.min(window.innerWidth / 400, (window.innerHeight - 2 * gap) / 800));
}

function fitBattleControls() {
    document.getElementById("battleWindow")?.style.setProperty("--battle-fit", battleFieldScale());
}
window.addEventListener("resize", fitBattleControls);

export function showBattleWindow(battle, myPlayerId) {
    // При исчезновении активного боя освобождаем карту для обычных приказов.
    if (!battle) return closeBattleWindow();
    const battleDefenderID = Number(battle.defender?.playerID ?? battle.targetOwnerBefore);
    // После переподключения полиция может ещё ждать автоматического выстрела. Ей некому нажать кнопку вручную.
    if (battle.status === "await_backshot_decision" && battle.pendingBackshot?.retreatingSide === "attacker"
        && battleDefenderID < 0 && Number(myPlayerId) > 0) {
        // Ограничиваем восстановление одним успешно отправленным запросом на событие.
        const recoveryKey = `${battle.id}:${battle.pendingBackshot.retreatingPlayerID}:${battle.rounds?.length ?? 0}`;
        if (!policeBackshotRecoveryRequests.has(recoveryKey)) {
            if (respondBattleBackshot(battle, true, myPlayerId)) policeBackshotRecoveryRequests.add(recoveryKey);
        }
    }
    // Новая готовность или смена бросающего требует обновления окна, даже если номер раунда не менялся.
    const readySignature = `${(battle.rollReadyPlayers ?? []).map(Number).sort((a, b) => a - b).join(",")}|${battle.nextAttackerRollerID ?? ""}|${battle.defenderID ?? battle.defender?.playerID ?? ""}`;
    // О завершённом бое могут сообщить несколько раз. Награду показываем один раз с учётом места в списке,
    // владельца и суммы.
    if (battle.status === "complete" && Array.isArray(battle.gloryAwards)) {
        for (const [index, award] of battle.gloryAwards.entries()) {
            const awardKey = `${battle.id}:${index}:${award.playerID}:${award.amount}`;
            if (shownBattleGloryAwards.has(awardKey)) continue;
            shownBattleGloryAwards.add(awardKey);
            // По имени получателя видно, кому прибавились очки. Организатору отдельно предлагаем разделить их.
            const recipient = activeGameState?.playersState?.find(player => Number(player.id) === Number(award.playerID));
            showGloryAwardNotice(award, recipient?.name);
        }
    }
    if (battle.status === "complete") showDoubleAttackGloryChoice(battle, myPlayerId);
    // Как только кто-то уже готов к следующему раунду, прежние кубики не должны выглядеть новым результатом.
    const nextRoundStarted = battle.status === "await_rolls" && (battle.rollReadyPlayers ?? []).length > 0;
    const currentRound = nextRoundStarted ? null : battle.currentRound;
    // Для обычного броска и выстрела вслед раздельно запоминаем, какую анимацию уже показали.
    const roundKey = currentRound ? `${battle.id}:${currentRound.roundNumber}` : null;
    // backshotKey — ключ показанного выстрела вслед.
    const backshotKey = backshotPresentationKey(battle);
    const existingWindow = document.getElementById("battleWindow");
    // Повторное сообщение этого же раунда не должно прерывать текущий показ или заново разбрасывать кубики.
    if (roundKey && roundKey === lastAnimatedBattleRoundKey
        && Date.now() < battleRoundPresentationUntil
        && existingWindow) {
        deferredBattleUpdate = { battle, myPlayerId };
        existingWindow.dataset.battleStatus = battle.status;
        return;
    }
    // Тот же принцип нужен для выстрела вслед, который может прийти отдельно от итогов раунда.
    if (backshotKey && backshotKey === lastAnimatedBackshotKey
        && Date.now() < battleBackshotPresentationUntil
        && existingWindow) {
        deferredBattleUpdate = { battle, myPlayerId };
        existingWindow.dataset.battleStatus = battle.status;
        return;
    }
    // Определяем, сколько ещё нужно показывать бросок и выстрел. Поступивший раньше ответ подождёт своей очереди.
    const normalizedRoundKey = roundKey ?? "";
    // roundPresentationUnlock — момент, с которого разрешено обновить окно боя.
    const roundPresentationUnlock = Boolean(existingWindow?.dataset.battlePresentation === "true"
        && Date.now() >= battleRoundPresentationUntil);
    // backshotPresentationUnlock — момент, с которого разрешено обновить окно боя.
    const backshotPresentationUnlock = Boolean(existingWindow?.dataset.battleBackshotPresentation === "true"
        && Date.now() >= battleBackshotPresentationUntil);
    // presentationUnlock — момент, с которого разрешено обновить окно боя.
    const presentationUnlock = roundPresentationUnlock || backshotPresentationUnlock;
    // Проверяем, относится ли открытое окно к тому же бою. Если и дальнейшие признаки совпадают, можно избежать
    // лишней перерисовки.
    if (existingWindow && existingWindow.dataset.battleId === String(battle.id)
        // Сравниваем номер уже показанного раунда с новым.
        && existingWindow.dataset.battleRound === normalizedRoundKey
        // Сверяем отметку результата выстрела вслед. Для отсутствующего результата используем пустую строку.
        && existingWindow.dataset.battleBackshot === (backshotKey ?? "")
        // Проверяем, не изменился ли этап боя.
        && existingWindow.dataset.battleStatus === battle.status
        // Сверяем список тех, кто уже подтвердил бросок.
        && existingWindow.dataset.battleReady === readySignature
        && !presentationUnlock) {
        return;
    }
    closeBattleWindow();
    document.getElementById("attackOverlay")?.remove();
    document.getElementById("attackWindow")?.remove();
    // Окно боя и фон создаём заново для согласованного положения. Старые кнопки больше не должны принимать
    // приказы.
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
    // На одном устройстве могут быть подключены оба участника. Доступность решения проверяем для каждого.
    const localPlayerIDs = new Set(getDeviceAccounts().map(account => Number(account.playerID)));
    if (myPlayerId !== null && myPlayerId !== undefined) localPlayerIDs.add(Number(myPlayerId));
    // Уже готовому игроку не предлагаем новый бросок. Результат показываем лишь при первом получении.
    const ready = (battle.rollReadyPlayers || []).map(Number);
    const animateRound = Boolean(roundKey && roundKey !== lastAnimatedBattleRoundKey);
    // Если раунд и выстрел пришли вместе, сначала проигрываем обычные кубики, затем последствия отхода.
    const pendingBackshotPresentation = Boolean(backshotKey && backshotKey !== lastAnimatedBackshotKey);
    const animateBackshot = pendingBackshotPresentation && !animateRound;
    const animateBackshotWhenReady = pendingBackshotPresentation;
    if (animateRound) modal.classList.add("battleWindowRollingIn");
    modal.dataset.battlePresentation = String(animateRound);
    modal.dataset.battleBackshotPresentation = String(animateBackshot);
    // Запоминаем момент, до которого нужно оставить раунд на экране, чтобы новое событие не оборвало движение.
    if (animateRound) {
        lastAnimatedBattleRoundKey = roundKey;
        battleRoundPresentationUntil = Date.now() + 3800;
    }
    // У выстрела отдельное время показа, потому что он может состояться и до первого броска.
    if (animateBackshot) {
        lastAnimatedBackshotKey = backshotKey;
        battleBackshotPresentationUntil = Date.now() + 2600;
    }
    // Если решение требует указать землю, отдаём выбор карте и оставляем подсказку.
    const mapChoice = beginBattleMapChoice(battle, myPlayerId);
    let retreatPrompt = "";
    // Подтвердить отступление должен тот, кто его запросил. Соперник не может распорядиться чужим отрядом.
    if (battle.status === "await_retreat_confirmation" && localPlayerIDs.has(Number(battle.pendingRetreatRequest?.playerID))) {
        retreatPrompt = `<section class="battleDecisionPrompt" role="dialog" aria-modal="true" aria-labelledby="battleDecisionTitle">
            <strong class="battleDecisionPlayer">${escapeModalText(battleParticipantName(battle.pendingRetreatRequest.playerID))}</strong>
            <span class="battleDecisionQuestion" id="battleDecisionTitle">Вы точно хотите отступить?</span>
            <div class="battleDecisionButtons"><button type="button" class="battlePromptButton" data-prompt-kind="retreat" data-player-id="${battle.pendingRetreatRequest.playerID}" data-answer="yes">Да</button><button type="button" class="battlePromptButton" data-prompt-kind="retreat" data-player-id="${battle.pendingRetreatRequest.playerID}" data-answer="no">Нет</button></div>
        </section>`;
    // Решение о выстреле появляется только у игрока, которому предстоит стрелять.
    } else if (battle.status === "await_backshot_decision" && localPlayerIDs.has(Number(battle.pendingBackshot?.shooterID))) {
        retreatPrompt = `<section class="battleDecisionPrompt" role="dialog" aria-modal="true" aria-labelledby="battleDecisionTitle">
            <strong class="battleDecisionPlayer">${escapeModalText(battleParticipantName(battle.pendingBackshot?.retreatingPlayerID))}</strong>
            <span class="battleDecisionQuestion" id="battleDecisionTitle">Отступает. Выстрелить в спину?</span>
            <div class="battleDecisionButtons"><button type="button" class="battlePromptButton" data-prompt-kind="backshot" data-player-id="${battle.pendingBackshot.shooterID}" data-answer="yes">Да</button><button type="button" class="battlePromptButton" data-prompt-kind="backshot" data-player-id="${battle.pendingBackshot.shooterID}" data-answer="no">Нет</button></div>
        </section>`;
    }
    // Для двух сторон готовим отдельные подписи, состав и доступные действия, сохраняя порядок на экране.
    const sideData = [
        { role: "defender", title: "Защитник", id: Number(battle.defenderID ?? battle.defender?.playerID), side: battle.defender,
            rolls: currentRound?.defenderRolls,
            losses: currentRound?.defenderLosses,
            opposingRolls: currentRound?.attackerRolls, opposingLosses: currentRound?.attackerLosses },
        { role: "attacker", title: "Атакующий", id: Number(battle.attackerID), side: battle.attacker,
            // При совместной атаке берём номер очередного бросающего союзника, иначе самого нападающего.
            rollerID: Number(battle.isDoubleAttack ? battle.nextAttackerRollerID : battle.attackerID),
            rolls: currentRound?.attackerRolls,
            losses: currentRound?.attackerLosses,
            opposingRolls: currentRound?.defenderRolls, opposingLosses: currentRound?.defenderLosses }
    ];
    // Собираем действия местных игроков, чтобы подключить автоброски после создания кнопок.
    const localChoices = [];
    const sideMarkup = sideData.map(item => {
        const player = activeGameState?.playersState?.find(entry => Number(entry.id) === item.id);
        // В совместной атаке организатор и бросающий могут различаться. Кнопка должна отвечать за назначенного
        // игрока.
        const actionID = item.rollerID ?? item.id;
        const local = item.role === "attacker"
            ? (battle.isDoubleAttack
                ? (item.side.participants ?? []).some(participant => localPlayerIDs.has(Number(participant.playerID)))
                : localPlayerIDs.has(item.id))
            : localPlayerIDs.has(item.id);
        // Уже подтвердивший участник ждёт остальных. Его повторный бросок не засчитывается.
        const canRoll = localPlayerIDs.has(actionID);
        // hasRolled — состояние готовности к броску.
        const hasRolled = ready.includes(actionID);
        // В auto читаем, включён ли автоматический бросок у этого игрока именно в текущем бою.
        const auto = getAutoBattleRoll(battle.id, actionID);
        // Для союзников сохраняем оба имени. Владение землёй и право бросать при этом могут принадлежать разным
        // людям.
        const sidePlayers = item.role === "attacker" && battle.isDoubleAttack
            ? `<div class="battleDamage">${(item.side.participants ?? []).map(participant => {
                const id = Number(participant.playerID);
                const score = battle.damageByAttacker?.find(entry => Number(entry.playerID) === id);
                const role = id === Number(battle.attackerID) ? "Организатор" : "Союзник";
                const name = escapeModalText(battleParticipantName(id));
                return `<div title="${role} · ${name}"><span>${name}</span><b>Урон ${score?.total ?? "—"}</b></div>`;
            }).join("")}</div>`
            : '<span class="battlePlayerName"></span>';
        const territoryColor = player?.color || "#b89b65";
        // В actions сначала кладём сообщение об ожидании решения. Для игрока, который может действовать, ниже появятся
        // кнопки.
        let actions = "<p class=\"battleWaiting\">Ожидается решение этого игрока.</p>";
        // Во время ожидания бросков игрок ещё может запросить отступление. У союзников эта возможность индивидуальна.
        if (battle.status === "await_rolls" && local) {
            const retreatButtons = battle.isDoubleAttack && item.role === "attacker"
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
            // Автобросок нужен только подключённому здесь участнику, который ещё не ответил.
            if (canRoll && !animateRound && auto && !hasRolled) localChoices.push({ type: "auto", playerID: actionID });
        }
        // Для решения об отступлении показываем ответ вместо кнопки очередного броска.
        if (battle.status === "await_retreat_destination" && item.role === "defender" && local) {
            actions = "<p class=\"battleWaiting\">Кликните по подсвеченной территории на карте для отступления.</p>";
        }
        // Проверяем, действительно ли игрок этой стороны должен ответить на вопрос о выстреле.
        if (battle.status === "await_boss_retreat") {
            const pending = battle.pendingBossRetreat?.find(entry => Number(entry.playerID) === item.id);
            if (pending && local) {
                actions = "<p class=\"battleWaiting\">Босс ранен · выберите подсвеченную территорию на карте.</p>";
                localChoices.push({ type: "boss", playerID: item.id });
            }
        }
        // Завершённый бой больше не принимает новые броски.
        if (battle.status === "complete") {
            // В winner сравниваем сторону победителя со стороной, которую рисуем. Совпадение означает победу этой стороны.
            const winner = battle.winner === item.role;
            actions = `<p class="battleWinner">${winner ? "Эта сторона победила" : "Бой завершён"}</p>`;
        }
        // Состав и потери показываем рядом с управлением этой стороны, чтобы не спутать кнопки союзников.
        const stats = battleSideStats(item, battle, currentRound, animateRound);
        const rollButton = actions.match(/<button type="button" class="battleRollButton"[\s\S]*?<\/button>/)?.[0] ?? "";
        // autoToggle — настройка автоматического выбора.
        const autoToggle = actions.match(/<label class="battleAutoRoll">[\s\S]*?<\/label>/)?.[0] ?? "";
        const retreatButtons = actions.match(/<button type="button" class="battleRetreatButton"[\s\S]*?<\/button>/g)?.join("") ?? "";
        const waiting = battle.status === "await_rolls" && local
            ? actions.match(/<(?:span|p) class="battleWaiting[^"]*">[^<]+<\/(?:span|p)>/)?.[0] ?? ""
            : "";
        // В dice получаем разметку бросков этой стороны с учётом кубиков напротив и текущей анимации.
        const dice = renderBattleDice(item.rolls, item.opposingRolls, item.role, animateRound);
        // Для каждой стороны возвращаем раздел окна со своим цветом, именем, составом, бросками и доступными решениями.
        return `<section class="battleSide battleSide-${item.role}" style="--battle-side-color:${territoryColor}">
            <header class="battleSideHeader"><span class="battleSideTitle">${item.title}</span>${sidePlayers}</header>
            ${item.role === "defender" ? `<div class="battleSideRetreat">${retreatButtons}</div>${stats}<div class="battleControls">${autoToggle}${rollButton}${waiting}</div><div class="battleDiceDock">${dice}</div>`
                : `<div class="battleDiceDock">${dice}</div><div class="battleControls">${rollButton}${autoToggle}${waiting}</div>${stats}<div class="battleSideRetreat">${retreatButtons}</div>`}
        </section>`;
    }).join("");
    // Для общей подписи боя нужны обе стороны, включая полицейского защитника без личной карточки.
    const defenderID = battle.defender?.playerID ?? battle.defenderID;
    const attackerID = battle.attacker?.playerID ?? battle.attackerID;
    const defenderName = battleSideName(defenderID, "Защитник");
    const attackerName = battleSideName(attackerID, "Атакующий");
    // Пока кубики движутся, сохраняем число бросков состоявшегося раунда. После потерь оно может уменьшиться.
    const attackerDiceCount = animateRound && currentRound?.attackerRolls?.length ? currentRound.attackerRolls.length : displayBattleDiceCount(battle.attacker);
    const defenderDiceCount = animateRound && currentRound?.defenderRolls?.length ? currentRound.defenderRolls.length : displayBattleDiceCount(battle.defender);
    // Объясняем, чьё решение сейчас нужно. Метки сторон связывают имена с рядами кубиков.
    const phaseStatus = battlePhaseStatus(battle, currentRound, ready, animateRound, mapChoice);
    const sideHat = `<span class="battleCenterEmblem" aria-hidden="true"><i class="battleHatCrown"></i><b class="battleHatBrim"></b></span>`;
    // Соединяем заголовок боя за территорию, данные обеих сторон и область выбора отступления. Здесь же показываем
    // результат выстрела вслед.
    modal.innerHTML = `<header class="battleWindowHeading">Бой за территорию ${battle.toTerrID}<small>${battle.fromTerrID} → ${battle.toTerrID}</small></header>
        <div class="battleDuelField">${sideMarkup}<div class="battleCenterDivider">${sideHat}<span class="battlePhaseStatus" role="status">${phaseStatus}</span>${sideHat}</div></div>
        <div class="battleMapPrompt${retreatPrompt ? " battleDecisionActive" : ""}" id="battleMapPrompt">${mapChoice ? "Выбор места отступления · отметьте территорию на карте" : ""}${retreatPrompt}${renderBackshotResult(battle, battle.backshotResult, animateBackshotWhenReady)}</div>`;
    // Для каждой кнопки броска определяем сторону и подписываем, сколько кубиков ей положено. Результат виден в
    // тексте кнопки.
    modal.querySelectorAll(".battleRollButton").forEach(button => {
        // По строке определяем сторону действия, чтобы одинаковые кнопки не путали участников.
        const role = button.closest(".battleSide")?.classList.contains("battleSide-defender") ? "defender" : "attacker";
        button.textContent = `Бросить кубики (${role === "defender" ? defenderDiceCount : attackerDiceCount})`;
    });
    modal.querySelectorAll(".battleSide-defender .battlePlayerName").forEach(node => { node.textContent = defenderName; });
    modal.querySelectorAll(".battleSide-attacker .battlePlayerName").forEach(node => { node.textContent = attackerName; });
    // Нажатия в бою не должны одновременно выбирать участки на карте.
    modal.addEventListener("click", event => event.stopPropagation());
    document.body.append(overlay, modal);
    fitBattleControls();
    // Запускаем нужный вид броска после размещения окна, когда уже известны координаты кубиков.
    if (animateRound) animateBattleDice(modal, battle, currentRound, localPlayerIDs);
    if (animateBackshot) animateBackshotDice(modal, battle, battle.backshotResult);
    // При выборе пути отхода должны оставаться доступны подсвеченные территории.
    if (mapChoice) {
        overlay.style.display = "none";
        modal.classList.add("battleMapSelection");
    }
    // Для каждой кнопки назначаем действие по щелчку. Ручной бросок отменяет запланированный автоматический и ждёт
    // возврата кубиков. Обе функции работают без результата.
    modal.querySelectorAll(".battleRollButton").forEach(button => button.addEventListener("click", event => {
        // Ручной бросок отменяет запланированный автоматический ответ того же игрока.
        const playerID = Number(event.currentTarget.dataset.playerId);
        const timer = autoBattleRollTimers.get(playerID);
        if (timer) { clearTimeout(timer); autoBattleRollTimers.delete(playerID); }
        rollBattleAfterDiceReturn(modal, battle, playerID);
    }));
    // Для каждого переключателя назначаем обработчик изменения. Он запоминает выбор игрока и запускает или отменяет
    // автоматический бросок. Возвращать данные не нужно.
    modal.querySelectorAll(".battleAutoRollInput").forEach(input => input.addEventListener("change", event => {
        // Настройку автоброска меняем только для владельца нажатого флажка.
        const playerID = Number(event.target.dataset.playerId);
        const enabled = event.target.checked;
        setAutoBattleRoll(battle.id, playerID, enabled);
        // При выключении отменяем ещё не сработавший таймер. При включении проверяем, не поступил ли уже ответ.
        const timer = autoBattleRollTimers.get(playerID);
        if (!enabled && timer) { clearTimeout(timer); autoBattleRollTimers.delete(playerID); }
        if (enabled && !ready.includes(playerID) && !animateRound) {
            rollBattleAfterDiceReturn(modal, battle, playerID);
        }
    }));
    // На каждой кнопке отступления щелчок вызывает запрос для её владельца. Значение обработчика не используется.
    modal.querySelectorAll(".battleRetreatButton").forEach(button => button.addEventListener("click", () =>
        // По нажатию передаём запрос отступления от имени игрока, чей номер указан на кнопке.
        requestBattleRetreat(battle, Number(button.dataset.playerId))));
    // Каждой кнопке ответа назначаем обработчик щелчка. Он различает согласие на отступление и выстрел вслед.
    // Результат уходит серверу.
    modal.querySelectorAll(".battlePromptButton").forEach(button => button.addEventListener("click", () => {
        // Одни и те же кнопки согласия используются для двух вопросов. Вид вопроса определяет, подтверждаем ли отход
        // или выстрел.
        const accept = button.dataset.answer === "yes";
        const playerID = Number(button.dataset.playerId);
        if (button.dataset.promptKind === "retreat") respondBattleRetreat(battle, accept, playerID);
        else respondBattleBackshot(battle, accept, playerID);
    }));
    // Не ставим второй таймер на игрока, чей автоматический ответ уже ожидается.
    for (const item of localChoices.filter(choice => choice.type === "auto")) {
        if (autoBattleRollTimers.has(item.playerID)) continue;
        const timer = setTimeout(() => {
            autoBattleRollTimers.delete(item.playerID);
            // К моменту срабатывания игрок мог выключить автобросок. Ещё раз сверяем его выбор.
            if (getAutoBattleRoll(battle.id, item.playerID) && !ready.includes(item.playerID)) {
                rollBattleAfterDiceReturn(modal, battle, item.playerID);
            }
        // Даём игроку 650 миллисекунд до автоматического действия.
        }, 650);
        autoBattleRollTimers.set(item.playerID, timer);
    }
    // После последней анимации оставляем секунду, чтобы прочитать исход боя.
    if (battle.status === "complete" && !animateRound && !animateBackshot) {
        battleCompletionTimer = setTimeout(() => finishCompletedBattle(battle.id), 1000);
    }
    // Обновляем численность уже после показа попаданий, иначе результат стал бы виден раньше кубиков.
    if (animateRound) {
        battleRoundResultTimer = setTimeout(() => {
            battleRoundResultTimer = null;
            for (const item of sideData) {
                const count = Number(item.side?.bandits) || 0;
                document.querySelectorAll(`#battleWindow .battleBanditForce[data-side="${item.role}"]`).forEach(node => { node.textContent = String(count); });
            }
        // Показываем промежуточный результат две секунды.
        }, 2000);
        battleRoundPresentationTimer = setTimeout(() => {
            battleRoundPresentationTimer = null;
            battleRoundPresentationUntil = 0;
            // Пока шла анимация, сервер мог прислать более свежий бой. Продолжаем с последнего полученного состояния.
            const latest = deferredBattleUpdate ?? { battle, myPlayerId };
            deferredBattleUpdate = null;
            showBattleWindow(latest.battle, latest.myPlayerId);
        }, Math.max(0, battleRoundPresentationUntil - Date.now()));
    }
    // После выстрела тоже проверяем отложенный ответ. Не теряем завершение боя или переход к следующему раунду.
    if (animateBackshot) {
        battleBackshotPresentationTimer = setTimeout(() => {
            battleBackshotPresentationTimer = null;
            battleBackshotPresentationUntil = 0;
            // latest — самые свежие полученные данные.
            const latest = deferredBattleUpdate ?? { battle, myPlayerId };
            deferredBattleUpdate = null;
            showBattleWindow(latest.battle, latest.myPlayerId);
        }, Math.max(0, battleBackshotPresentationUntil - Date.now()));
    }
}

// После совместного захвата предлагает организатору один раз решить, отдавать ли союзнику очко славы. Значение
// не возвращает.
export function showDoubleAttackGloryChoice(battle, myPlayerId = JSON.parse(localStorage.getItem("activePlayer") || "null")) {
    // Вопрос о разделе очков нужен только организатору и лишь пока его решение ещё ожидается.
    if (!battle?.glorySharePending || Number(battle.glorySharePending.organizerID) !== Number(myPlayerId)
        || shownDoubleAttackGloryChoices.has(String(battle.id))) return;
    shownDoubleAttackGloryChoices.add(String(battle.id));
    document.getElementById("doubleAttackGloryOverlay")?.remove();
    document.getElementById("doubleAttackGloryWindow")?.remove();
    // Отдельное окно не даёт случайно выбрать новую цель вместо ответа о награде.
    const pending = battle.glorySharePending;
    const overlay = document.createElement("div");
    overlay.id = "doubleAttackGloryOverlay";
    overlay.className = "doubleAttackGloryOverlay";
    const modal = document.createElement("section");
    modal.id = "doubleAttackGloryWindow";
    modal.className = "doubleAttackGloryWindow";
    // В вопросе поясняем, что передача очка изменит счёт обоих союзников.
    const title = document.createElement("h2");
    title.textContent = "Слава за захват";
    const description = document.createElement("p");
    description.textContent = `Вы получили ${Number(pending.amount) || 0} очка славы за захват полиции. Хотите передать союзнику одно очко?`;
    // Даём два явных варианта, чтобы организатор мог оставить награду себе или поделиться.
    const actions = document.createElement("div");
    actions.className = "doubleAttackGloryActions";
    // В keep создаём кнопку, которая позволит организатору оставить себе всю славу за захват.
    const keep = document.createElement("button");
    keep.type = "button";
    keep.className = "gameModalButton gameModalButtonSecondary";
    keep.textContent = "Оставить всё себе";
    // В share создаём кнопку для передачи союзнику одного очка славы.
    const share = document.createElement("button");
    share.type = "button";
    share.className = "gameModalButton";
    share.textContent = "Поделиться";
    // Когда организатор ответил, отправляет выбор серверу и убирает окно. Значение не возвращает.
    const finish = value => {
        // После выбора закрываем вопрос и связываем ответ с завершившимся боем.
        chooseDoubleAttackGlory(battle.id, value);
        overlay.remove(); modal.remove();
    };
    // Кнопки различаются только решением о передаче очка.
    keep.addEventListener("click", () => finish(false));
    share.addEventListener("click", () => finish(true));
    actions.append(keep, share);
    modal.append(title, description, actions);
    // Щелчок по фону оставляет награду организатору. Нажатие внутри окна не должно вызвать этот отказ.
    overlay.addEventListener("click", () => finish(false));
    modal.addEventListener("click", event => event.stopPropagation());
    document.body.append(overlay, modal);
}

// При изменении славы показывает короткое сообщение с возможной второй строкой. Значение не возвращает.
function showGloryNotice(message, secondLine = null) {
    // В stack ищем общую область для сообщений о наградах, чтобы они появлялись друг под другом.
    let stack = document.getElementById("gloryNoticeStack");
    // Для нескольких наград нужен общий список, чтобы сообщения появлялись рядом и не перекрывали друг друга.
    if (!stack) {
        stack = document.createElement("div");
        stack.id = "gloryNoticeStack";
        stack.className = "gloryNoticeStack";
        document.body.append(stack);
    }
    // В первой строке показываем главное изменение счёта.
    const notice = document.createElement("div");
    notice.className = "gloryNotice";
    const firstLine = document.createElement("div");
    firstLine.textContent = message;
    notice.append(firstLine);
    // Дополнительное объяснение занимает место, только когда известна причина награды.
    if (secondLine) {
        // В detailLine создаём место для дополнительной строки сообщения о славе.
        const detailLine = document.createElement("div");
        detailLine.className = "gloryNoticeDetail";
        detailLine.textContent = secondLine;
        notice.append(detailLine);
    }
    stack.append(notice);
    window.setTimeout(() => {
        notice.remove();
        // Убираем пустую область уведомлений, чтобы она не перекрывала карту.
        if (!stack.childElementCount) stack.remove();
    // Убираем уведомление о славе через шесть с половиной секунд.
    }, 6500);
}

// После решения организатора показывает, кому достались очки за общую атаку. Значение не возвращает.
export function showDoubleAttackGloryResult({ share, organizerID, helperID }) {
    // В сообщении о разделе нужны оба имени. Иначе на общем устройстве трудно понять, от кого к кому перешло
    // очко.
    const organizer = activeGameState?.playersState?.find(player => Number(player.id) === Number(organizerID));
    const helper = activeGameState?.playersState?.find(player => Number(player.id) === Number(helperID));
    const organizerName = organizer?.name ?? `Игрок ${organizerID}`;
    const helperName = helper?.name ?? `Игрок ${helperID}`;
    showGloryNotice(share
        ? `${organizerName} поделился очком славы с ${helperName}.`
        : `${organizerName} решил оставить всю славу себе.`);
}

// При получении награды показывает получателя, количество очков и при наличии текст квеста. Значение не
// возвращает.
export function showGloryAwardNotice(award, recipientName = null, questText = null) {
    // Для подписи требуется величина награды без отрицательных значений.
    const amount = Math.max(0, Number(award?.amount) || 0);
    // В lastTwo оставляем последние две цифры числа для исключений от 11 до 14.
    const lastTwo = amount % 100;
    // В last оставляем последнюю цифру, чтобы выбрать «очко», «очка» или «очков».
    const last = amount % 10;
    // В points подбираем слово к числу очков. Для окончаний от 11 до 14 всегда пишем «очков».
    const points = lastTwo >= 11 && lastTwo <= 14 ? "очков"
        : last === 1 ? "очко" : last >= 2 && last <= 4 ? "очка" : "очков";
    // Связываем начисление с владельцем и причиной, чтобы было ясно, за что изменилась слава.
    const recipient = recipientName ?? `Игрок ${award?.playerID ?? "?"}`;
    const reason = String(award?.reason ?? "");
    // Награду за квест можно дополнить описанием карты. Для боевых наград используем название события.
    const isQuest = reason.startsWith("quest:");
    const description = isQuest ? "за выполнение квеста"
        : reason === "policeDepartmentCaptured" ? "за захват полицейского департамента"
        : reason === "policeStationCaptured" ? "за захват полицейского участка"
        : reason === "bossKilled" ? "за победу над боссом"
        : reason === "bossDamaged" ? "за ранение босса"
        : reason === "defendedInMinority" ? "за защиту меньшими силами"
        : "за бой";
    // Добавляем текст задания, когда он доступен получателю.
    const questDescription = questText || (isQuest ? reason.slice("quest:".length) : null);
    showGloryNotice(`${recipient} получил ${amount} ${points} славы ${description}.`, isQuest ? `Квест: ${questDescription}` : null);
}

// При аресте или освобождении объясняет, какие фигуры затронуты событием. Значение не возвращает.
export function showPrisonNotice(events = []) {
    // В stackID задаём постоянное имя области уведомлений тюрьмы для повторного поиска.
    const stackID = "prisonNoticeStack";
    // В stack ищем существующую область для сообщений тюрьмы. Если её ещё нет, ниже создадим.
    let stack = document.getElementById(stackID);
    // Аресты и освобождения нескольких групп должны быть видны одновременно. Размещаем их в одном списке.
    if (!stack) {
        stack = document.createElement("div");
        stack.id = stackID;
        // Создаём область для нескольких уведомлений об арестах или освобождении, чтобы сообщения не перекрывали друг
        // друга.
        Object.assign(stack.style, {
            position: "fixed", top: "16px", right: "16px", zIndex: "12000",
            display: "flex", flexDirection: "column", gap: "8px", maxWidth: "min(420px, calc(100vw - 32px))"
        });
        document.body.append(stack);
    }
    // Для подписи числа возвращает нужную форму русского слова с учётом последних двух цифр.
    const plural = (count, forms) => {
        // Убираем знак у количества и берём последние две цифры для проверки исключений от 11 до 14.
        const n = Math.abs(Number(count)) % 100;
        // Последняя цифра отличает, например, одного бандита от двух или пяти.
        const last = n % 10;
        // В русском языке числа от 11 до 19 требуют той же формы, что и пять, даже если заканчиваются на единицу.
        if (n > 10 && n < 20) return forms[2];
        // Для остальных чисел смотрим на последнюю цифру, например «21 бандит» и «22 бандита».
        if (last > 1 && last < 5) return forms[1];
        if (last === 1) return forms[0];
        return forms[2];
    };
    // По каждой группе перечисляем только те виды фигур, которые действительно попали в тюрьму или вышли.
    for (const event of events ?? []) {
        // parts — части строки для сборки сообщения.
        const parts = [];
        const bandits = Math.max(0, Number(event.bandits) || 0);
        const generals = Math.max(0, Number(event.generals) || 0);
        if (event.boss) parts.push("босс");
        // Если есть генералы, добавляем их число и подходящую форму слова «генерал».
        if (generals) parts.push(`${generals} ${plural(generals, ["генерал", "генерала", "генералов"])}`);
        // Если есть бандиты, добавляем их число и подходящую форму слова «бандит».
        if (bandits) parts.push(`${bandits} ${plural(bandits, ["бандит", "бандита", "бандитов"])}`);
        // Если никто не сменил положение, пустое уведомление не нужно.
        if (!parts.length) continue;
        const name = event.playerName || `Игрок ${event.playerID ?? ""}`.trim();
        // По глаголу в сообщении игрок отличит арест от возвращения в свой гарнизон.
        const text = event.action === "jailed"
            ? `${name}: в тюрьму отправлены ${parts.join(", ")}.`
            : `${name}: из тюрьмы вышли ${parts.join(", ")}.`;
        // Отдельная карточка на событие позволяет заметить последствия для нескольких владельцев.
        const notice = document.createElement("div");
        notice.className = "prisonNotice";
        notice.textContent = text;
        // Оформляем одну строку события тюрьмы внутри общего списка уведомлений.
        Object.assign(notice.style, {
            padding: "12px 16px", borderRadius: "10px", color: "#f6ead0",
            background: "rgba(24, 21, 18, .96)", border: "1px solid #a68b5b",
            boxShadow: "0 6px 24px rgba(0,0,0,.4)", fontSize: "14px", lineHeight: "1.4"
        });
        stack.append(notice);
        window.setTimeout(() => {
            notice.remove();
            // Последнее исчезнувшее уведомление освобождает место для работы с картой.
            if (!stack.childElementCount) stack.remove();
        // Оставляем сообщение об аресте или освобождении на семь секунд.
        }, 7000);
    }
}





/*
============================================================
==========================  HIRE  ==========================
============================================================
*/


// По выбору своей территории открывает форму найма, показывает доступный состав и стоимость. Значение не
// возвращает.
export function showHireWindow(hireInfo) {
    // Не допускаем открытия нескольких окон одновременно
    document.getElementById("hireOverlay")?.remove();
    document.getElementById("hireWindow")?.remove();

    // На время покупки отделяем окно найма от выбора гарнизона на поле.
    const overlay = document.createElement("div");
    overlay.id = "hireOverlay";

    const modal = document.createElement("div");
    modal.id = "hireWindow";

    // Флажок генерала нужен только в тех гарнизонах, где его ещё разрешено нанять.
    const generalOption = hireInfo.hireGeneral
        ? `
            <label class="hireGeneralOption">
                <input type="checkbox" id="hireGeneral">
                Нанять генерала
            </label>
          `
        : "";

    // Собираем окно найма. Игрок может выбрать число бандитов и генерала, сразу увидеть сумму покупки, остаток денег
    // и прогноз на ход.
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

    // При завершении найма закрывает форму и затемнение. Значение не возвращает.
    const closeWindow = () => {
        overlay.remove();
        modal.remove();
    };

    // При нажатии на ползунок окно остаётся открытым. По фону игрок может выйти без покупки.
    overlay.addEventListener("click", closeWindow);
    modal.addEventListener("click", event => event.stopPropagation());

    document.body.append(overlay, modal);

    // Число бандитов и решение о генерале определяют общую стоимость заказа.
    const banditsSlider = modal.querySelector("#hireBandits");
    const generalCheckbox = modal.querySelector("#hireGeneral");
    // Цены берём из правил комнаты, а деньги из баланса игрока, за которого оформляется наём.
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(hireInfo.playerID));
    const balance = player?.balance ?? {};
    const prices = activeGameState?.gameSettings?.prices ?? {};
    const moneyNow = Number(balance.playerMoney ?? player?.money) || 0;
    // В балансе зарплаты могут быть записаны со знаком минус. Для цены покупки нужна положительная величина.
    const banditPrice = Math.abs(Number(prices.banditsPrice) || 0);
    // generalPrice — ставка за одного бойца этого вида.
    const generalPrice = Math.abs(Number(prices.generalsPrice) || 0);
    const hireButton = modal.querySelector("#hireConfirmButton");
    // Для предпросмотра найма возвращает сумму в тысячах долларов с необязательным знаком.
    const formatMoney = (amount, signed = false) => `${signed && amount > 0 ? "+" : ""}${Math.round(amount).toLocaleString("ru-RU")} 000 $`;
    // При каждом изменении покупки пересчитывает стоимость, остаток денег и будущие выплаты. Значение не возвращает.
    const updateHirePreview = () => {
        // За генерала сразу платим двойную ставку. Если средств недостаточно, снимаем флажок, чтобы не учитывать его
        // стоимость.
        if (generalCheckbox) {
            generalCheckbox.disabled = moneyNow < generalPrice * 2;
            if (generalCheckbox.disabled) generalCheckbox.checked = false;
        }
        // В general получаем ответ на вопрос, выбрана ли покупка генерала. Если флажка нет, ответ false.
        const general = Boolean(generalCheckbox?.checked);
        // После выбора генерала вычитаем его цену и делим остаток на двойную ставку бандита. Округляем вниз, потому
        // что купить часть фигуры нельзя.
        const affordableBandits = banditPrice > 0
            ? Math.floor(Math.max(0, moneyNow - Number(general) * generalPrice * 2) / (banditPrice * 2))
            : Number(hireInfo.hireBandits) || 0;
        // Из двух ограничений, по деньгам и по гарнизону, действует меньшее.
        const banditLimit = Math.min(Number(hireInfo.hireBandits) || 0, affordableBandits);
        banditsSlider.max = String(banditLimit);
        // Если после выбора генерала старый заказ стал слишком дорогим, сдвигаем ползунок к доступному максимуму.
        if (Number(banditsSlider.value) > banditLimit) banditsSlider.value = String(banditLimit);
        modal.querySelector("#hireBanditsValue").textContent = banditsSlider.value;
        // За покупку сейчас списывается двойная ставка. Например, при ставке 20 трое бандитов обойдутся в 120.
        const bandits = Number(banditsSlider.value) || 0;
        // hireCost — полная стоимость выбранной покупки.
        const hireCost = (bandits * banditPrice + Number(general) * generalPrice) * 2;
        // В прогнозе будущего хода учитываем обычную зарплату. Те же трое при ставке 20 уменьшат прогноз на 60.
        const nextChange = (Number(balance.playerMoneyNextMove) || 0)
            - bandits * banditPrice - Number(general) * generalPrice;
        modal.querySelector("#hireCurrentMoney").textContent = formatMoney(moneyNow);
        modal.querySelector("#hireCost").textContent = hireCost > 0 ? `−${formatMoney(hireCost)}` : formatMoney(0);
        modal.querySelector("#hireNextChange").textContent = formatMoney(nextChange, true);
        modal.querySelector("#hireAfterNext").textContent = formatMoney(moneyNow - hireCost + nextChange);
        hireButton.disabled = (bandits <= 0 && !general) || hireCost > moneyNow;
    };
    // Обновляем расчёт при каждом движении ползунка до отправки заявки.
    banditsSlider.addEventListener("input", updateHirePreview);
    generalCheckbox?.addEventListener("change", updateHirePreview);
    updateHirePreview();

    // При подтверждении покупки передаём выбранное количество бойцов игровой логике. Ответ о найме придёт отдельно.
    modal.querySelector("#hireConfirmButton").addEventListener("click", () => {
        // Для подтверждения заказа связываем фигуры с владельцем и конкретным гарнизоном.
        const selectedHire = {
            roomID: hireInfo.roomID,
            terrID: hireInfo.terrID,
            hireGeneral: hireInfo.hireGeneral
                && modal.querySelector("#hireGeneral").checked,
            hireBandits: Number(banditsSlider.value)
        };

        // Перед отправкой ещё раз проверяем сумму. Закрываем окно только после успешной передачи заявки.
        const totalCost = (selectedHire.hireBandits * banditPrice + Number(selectedHire.hireGeneral) * generalPrice) * 2;
        if (totalCost > moneyNow) return;

        if (reqHire(selectedHire)) closeWindow();
    });
}

// После успешного найма рисует фишку нового генерала на нужной территории. Значение не возвращает.
export function animation_hireGeneral(gotHireInfo){
    // Если игрок купил одних бандитов, новую фишку генерала создавать не нужно.
    if (gotHireInfo?.hireGeneral !== true) return;
    //create General tocken
    // Новый командир уже добавлен в список владельца. По нему определяем цвет и номер изображения.
    const player = activeGameState?.playersState?.find(pl => Number(pl.id) === Number(gotHireInfo.playerID));
    if (!player?.generals?.length || !activeMapData) return;
    // playerRGBcolor — составляющие цвета для отрисовки.
    const playerRGBcolor = hexToRgb(player.color) ?? {r: 120, g: 120, b: 120};
    const index = player.generals.length - 1;

    // Место на карте берём из подтверждённой позиции генерала, даже если игрок уже выбрал другую землю.
    const general = player.generals[index];
    const position = activeMapData.territories.find(ter => Number(ter.id) === Number(general.pos))?.generals;
    if (!position) return;
    // Показываем новую фишку отдельно, сохраняя на поле прежних командиров.
    const token = createGeneralToken(player.id, playerRGBcolor, markerSize*scale, index + 1);
    // Умножаем координаты нового генерала на масштаб и помещаем фишку на карту.
    token.setAttribute("transform", `translate(${position[0]*scale} ${position[1]*scale})`);

    //createGeneralToken(gotHireInfo.playerID, playerRGBcolor, size, index)

}

// После найма обновляет число на фишке бандитов выбранной территории. Значение не возвращает.
export function animation_hireBandits(gotHireInfo){
    // Обновляем число на постоянной фишке по подтверждённому гарнизону. При повторном показе наём не прибавится
    // дважды.
    const token = document.getElementById(`t_${gotHireInfo.terrID}_bandit`);
    // toText — фишка или подпись в начале либо конце движения.
    const toText = token?.querySelector("text");
    const territory = activeGameState?.territoriesState?.find(t => Number(t.id) === Number(gotHireInfo.terrID));
    if (toText && territory) toText.textContent = String(territory.bandits);
}
/*
============================================================
========================  ALLGEMEIN  =======================
============================================================
*/


// По запросу обзора подсвечивает всех соседей выбранной территории. Значение не возвращает.
export function showAllTerrTarget(terrInfo){
    // Для обзора доступных участков используем номера из загруженной карты.
    let allNeighborTerrId = activeMapData?.territories?.find(item => Number(item.id) === Number(terrInfo.id))?.neighbors ?? [];
    allNeighborTerrId.forEach(neighborID => {colorPolygon(neighborID,0,0,0,0.5); });


};

// При выборе пути отхода выделяет разрешённые сервером территории цветом отступающего. Значение не возвращает.
export function showBattleRetreatTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    // При отступлении цвет подсказки указывает, чьи люди сейчас выбирают путь отхода.
    const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID));
    const color = player?.color ? hexToRgb(player.color) : null;
    // rgb — составляющие цвета для отрисовки.
    const rgb = color ?? { r: 235, g: 220, b: 185 };
    territoryIDs.forEach(territoryID => colorPolygon(territoryID, rgb.r, rgb.g, rgb.b, 0.9));
}

// При выходе из тюрьмы показывает места, куда можно вернуть отряд.
export function showPrisonReleaseTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    // Места для освобождения связываем с цветом владельца заключённых, даже если сейчас выбран другой аккаунт.
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    territoryIDs.forEach(id => colorPolygon(id, color.r, color.g, color.b, 0.9));
}

// При долге по зарплате подсвечивает допустимые места снятия бандитов и показывает, сколько осталось убрать.
// Значение не возвращает.
export function showWageLossTargets(territoryIDs = [], remaining = 0, playerID = null) {
    clearAllTerrTarget();
    // Снятие людей за долг относится к конкретному игроку. Подсветка показывает только предложенные ему
    // гарнизоны.
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    const svg = document.getElementById("polygonSvg");
    // Для каждой допустимой территории выделяем контур и разрешаем щелчок для снятия бандита. Отдельного результата
    // нет.
    territoryIDs.forEach(id => {
        // Если нужного контура нет в этом рисунке, остальные варианты всё равно должны остаться доступными.
        const polygon = document.getElementById(`t_${id}_plg`);
        if (!polygon) return;
        colorPolygon(id, color.r, color.g, color.b, 0.8);
        polygon.setAttribute("pointer-events", "all");
        svg?.appendChild(polygon);
    });
    showMapSelectionHint(`Нужно убрать ещё ${remaining} бандитов. Снимайте по одному с территории с наибольшим числом бандитов. При равенстве выберите, с какой начать.`);
}

// При очередном шаге расстановки выделяет разрешённые места и поднимает их над перекрывающимися областями.
// Значение не возвращает.
export function showInitialSetupTargets(territoryIDs = [], playerID) {
    clearAllTerrTarget();
    // При расстановке цвет показывает, чей сейчас выбор, даже если на земле ещё нет фишек.
    const color = hexToRgb(activeGameState?.playersState?.find(item => Number(item.id) === Number(playerID))?.color ?? "#e7be54");
    const svg = document.getElementById("polygonSvg");
    // Для каждого разрешённого места расстановки поднимаем и подсвечиваем контур. Отдельного результата нет.
    territoryIDs.forEach(id => {
        // Поднимаем доступный контур над перекрывающимися элементами, чтобы по нему можно было нажать.
        const polygon = document.getElementById(`t_${id}_plg`);
        if (!polygon) return;
        colorPolygon(id, color.r, color.g, color.b, 0.9);
        polygon.setAttribute("pointer-events", "all");
        // Raise legal placement polygons above overlapping polygons so clicks match their visible territory.
        svg?.appendChild(polygon);
    });
}

// При выборе союзника для совместной атаки отмечает подходящие территории. Значение не возвращает.
export function showDoubleAttackTargets(territoryIDs = []) {
    clearAllTerrTarget();
    // Для выбора помощника показываем только места, из которых возможна атака на ту же цель.
    const svg = document.getElementById("polygonSvg");
    for (const territoryID of territoryIDs) {
        // Цвет каждого участка берём у его владельца. Так видно, кому уйдёт приглашение.
        const territory = activeTerritoriesState?.find(item => Number(item.id) === Number(territoryID));
        const player = activeGameState?.playersState?.find(item => Number(item.id) === Number(territory?.owner));
        const rgb = hexToRgb(player?.color ?? "#dfc28c") ?? { r: 223, g: 194, b: 140 };
        // Пропускаем отсутствующий контур, не прерывая подсветку других союзников.
        const polygon = document.getElementById(`t_${territoryID}_plg`);
        if (!polygon) continue;
        colorPolygon(territoryID, rgb.r, rgb.g, rgb.b, 0.48);
        polygon.setAttribute("pointer-events", "all");
        // Selected territories sit above overlapping unselected map polygons, so their click handler wins.
        svg?.appendChild(polygon);
    }
}

// Когда требуется щелчок по карте, показывает подсказку о нужном действии. Значение не возвращает.
export function showMapSelectionHint(message) {
    document.getElementById("doubleAttackMapHint")?.remove();
    // Оставляем одну подсказку о том, что сейчас означает щелчок по полю.
    const hint = document.createElement("div");
    hint.id = "doubleAttackMapHint";
    hint.textContent = message;
    document.getElementById("gameScreen")?.appendChild(hint);
}

// После выбора места убирает подсказку с карты. Значение не возвращает.
export function closeMapSelectionHint() {
    // Когда выбор окончен, прежняя инструкция больше не должна мешать следующему действию.
    document.getElementById("doubleAttackMapHint")?.remove();
}

// В начале шага расстановки показывает имя игрока и объясняет, что поставить на карту. Значение не возвращает.
export function showInitialSetupPrompt({ playerName, message }) {
    document.getElementById("initialSetupPromptOverlay")?.remove();
    document.getElementById("initialSetupPromptWindow")?.remove();
    // Перед передачей хода при расстановке показываем, кто выбирает следующую фигуру.
    const overlay = document.createElement("div");
    overlay.id = "initialSetupPromptOverlay";
    // В вопросе соединяем имя, вид фигуры и прогресс, чтобы на общем экране было понятно, кому действовать.
    const modal = document.createElement("section");
    modal.id = "initialSetupPromptWindow";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "initialSetupPromptTitle");
    // В приглашении к расстановке показываем имя действующего игрока и поясняем, какую фигуру ему поставить.
    modal.innerHTML = `
        <h2 id="initialSetupPromptTitle">Стартовая расстановка</h2>
        <p class="initialSetupPromptPlayer"></p>
        <p class="initialSetupPromptMessage"></p>
        <button type="button" id="initialSetupPromptContinue">Понятно</button>`;
    modal.querySelector(".initialSetupPromptPlayer").textContent = playerName;
    modal.querySelector(".initialSetupPromptMessage").textContent = message;
    // По нажатию закрытия убирает текущее приглашение к расстановке. Значение не возвращает.
    const close = () => { overlay.remove(); modal.remove(); };
    // Закрытие подсказки даёт доступ к карте. Само место игрок укажет следующим нажатием.
    overlay.addEventListener("click", close);
    modal.addEventListener("click", event => event.stopPropagation());
    modal.querySelector("#initialSetupPromptContinue").addEventListener("click", close);
    document.body.append(overlay, modal);
}

// При смене этапа удаляет окно расстановки и его фон. Значение не возвращает.
export function closeInitialSetupPrompt() {
    // При переходе к обычной игре убираем и подсказку, и её фон.
    document.getElementById("initialSetupPromptOverlay")?.remove();
    document.getElementById("initialSetupPromptWindow")?.remove();
}

// По завершении или отмене выбора снимает временную подсветку территорий. Значение не возвращает.
export function clearAllTerrTarget(){
    // Обнуляем цвет, сохраняя сами границы. Они ещё понадобятся для новых действий.
    const svg = document.getElementById("polygonSvg");
    // После выбора обходим все территории и возвращаем контурам обычный вид. Значение не возвращаем.
    activeMapData?.territories?.forEach(terr => {
        colorPolygon(terr.id,0,0,0,0);
        // Убираем специальные правила приёма щелчков и восстанавливаем порядок участков после подсветки.
        const polygon = document.getElementById(`t_${terr.id}_plg`);
        polygon?.removeAttribute("pointer-events");
        if (polygon && svg) svg.appendChild(polygon);
    });
    // Закрываем и текстовый совет, чтобы он не просил выбрать уже неактуальную цель.
    closeMapSelectionHint();
}

