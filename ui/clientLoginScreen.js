// Стартовый экран от входа по логину до выбора комнаты. Кнопки отправляют запросы, а ответы приходят в
// clientRequestFromServer.js.
// Подключаем связь с сервером и аккаунтами из ./clientNetwork.js.
import { sendtoServer, getDeviceAccounts, getPrimaryDeviceAccountID } from "../clientNetwork.js";

// Для входа и регистрации используется одно место на странице. Режим определяет набор полей и действие
// основной кнопки.
let authMode = "login";


// При первом входе создаёт форму и готовит переключение между входом и регистрацией. Значение не возвращает.
export function createLoginScreen(){

    // После выхода нужно вернуть доступ к форме, даже если до этого был открыт игровой стол.
    const loginScreen = document.getElementById("loginScreen");
    if(!loginScreen){
        console.error("loginScreen not found");
        return;
    }

    authMode = "login";
    renderAuthForm();
    showLoginScreen()

}

// При смене режима подставляет нужные поля формы и привязывает кнопки. Значение не возвращает.
function renderAuthForm() {
    // При смене режима заменяем содержимое формы. Для нового аккаунта дополнительно понадобятся имя и
    // подтверждение пароля.
    const loginScreen = document.getElementById("loginScreen");
    if (!loginScreen) return;
    const registering = authMode === "register";
    // Заменяем содержимое формы по выбранному режиму. Для регистрации нужны имя и повтор пароля, для обычного входа
    // достаточно логина и пароля.
    loginScreen.innerHTML = registering ? `
        <div id="login_text">Создать аккаунт</div>
        <div id="auth_message" role="status"></div>
        <input type="text" id="login_input" class="login_input register_input" placeholder="Логин" autocomplete="username" maxlength="32" required />
        <input type="text" id="name_input" class="login_input register_input" placeholder="Имя игрока" maxlength="40" required />
        <input type="password" id="password_input" class="login_input register_input" placeholder="Пароль (от 8 символов)" autocomplete="new-password" maxlength="128" required />
        <input type="password" id="confirm_password_input" class="login_input register_input" placeholder="Повторите пароль" autocomplete="new-password" maxlength="128" required />
        <button type="button" id="register_button" class="button_0">Создать аккаунт</button>
        <button type="button" id="backToLogin_button" class="button_0">Назад ко входу</button>
    ` : `
        <div id="login_text">Please login</div>
        <div id="auth_message" role="status"></div>
        <input type="text" id="login_input" class="login_input" placeholder="Login" autocomplete="username" required />
        <input type="password" id="password_input" class="login_input" placeholder="Password" autocomplete="current-password" required />
        <button type="button" id="login_button" class="button_0">Sign In</button>
        <button type="button" id="openRegister_button" class="button_0">I'm new here. Register me</button>
    `;
    loginScreen.classList.toggle("register-mode", registering);
    // В режиме регистрации основная кнопка создаёт профиль, а ссылка возврата позволяет использовать
    // существующий.
    if (registering) {
        document.getElementById("register_button").addEventListener("click", registerBtn_click);
        document.getElementById("backToLogin_button").addEventListener("click", () => {
            authMode = "login";
            renderAuthForm();
        });
    // В режиме входа проверяем пароль. Создание новой записи доступно отдельным действием.
    } else {
        document.getElementById("login_button").addEventListener("click", loginBtn_click);
        document.getElementById("openRegister_button").addEventListener("click", () => {
            authMode = "register";
            renderAuthForm();
        });
    }
}

// При сообщении о входе или регистрации показываем текст в форме. Возвращаемое значение не требуется.
window.addEventListener("auth-message", event => {
    // На этом же месте показываем и ошибки, и успешную регистрацию. Цвет помогает различить результат.
    const message = document.getElementById("auth_message");
    if (message) message.textContent = event.detail?.text ?? "";
    if (message) message.classList.toggle("error", Boolean(event.detail?.error));
});

// Когда нужно войти, показывает стартовую область с формой авторизации. Значение не возвращает.
export function showLoginScreen(){
    document.getElementById("logo_img").style.height = "40%";
    document.getElementById("loginScreen").style.height = "50%";
    document.getElementById("lobbyScreen").style.height = "0%";
}


// По нажатию кнопки входа читает заполненные поля и передаёт их для отправки. Значение не возвращает.
function loginBtn_click(){
    // Вход требует обеих частей пары. При незаполненной форме запрос ещё не нужен.
    let login = document.getElementById("login_input").value;
    let password = document.getElementById("password_input").value;
    if (!login || !password) return;
    setAuthMessage("");
    loginOnServer(login, password);
}

// При регистрации проверяет поля и совпадение паролей, затем отправляет заявку. Отдельного значения не
// возвращает.
function registerBtn_click() {
    // Имя увидят игроки в комнате, а по логину можно будет войти и получить приглашение.
    const login = document.getElementById("login_input").value.trim();
    const name = document.getElementById("name_input").value.trim();
    const password = document.getElementById("password_input").value;
    const confirmation = document.getElementById("confirm_password_input").value;
    // Повторный ввод помогает заметить опечатку, пока аккаунт ещё не создан.
    if (!login || !name || !password || !confirmation) return setAuthMessage("Заполните все поля.", true);
    if (password !== confirmation) return setAuthMessage("Пароли не совпадают.", true);
    // Слишком короткий пароль можно исправить прямо здесь, без ожидания ответа.
    if (password.length < 8) return setAuthMessage("Пароль должен содержать не менее 8 символов.", true);
    setAuthMessage("");
    // Если связи нет, регистрация ещё не состоялась. Оставляем игроку возможность повторить попытку.
    if (!sendtoServer("newClientRegistration", { login, name, password })) {
        setAuthMessage("Нет соединения с сервером. Попробуйте ещё раз.", true);
    }
}

// При подсказке или ошибке выводит текст в форме и меняет его оформление. Значение не возвращает.
function setAuthMessage(text, error = false) {
    // Серверный ответ мог прийти после закрытия формы. Тогда обновлять сообщение уже негде.
    const message = document.getElementById("auth_message");
    if (!message) return;
    message.textContent = text;
    message.classList.toggle("error", error);
}

// После заполнения формы отправляет логин и пароль на проверку серверу. Значение не возвращает.
function loginOnServer(login, password) {
    // Передаём данные для получения ключа. Сам игровой стол откроется после подтверждения личности.
    let dataToSend = {login: login, password: password };
    sendtoServer("loginOnServer", dataToSend);
}




// После загрузки комнат собирает экран лобби и назначает действия кнопкам. Значение не возвращает.
export function createLobbyScreen(rooms = []){
    // После входа на месте формы нужен выбор между своими столами, созданием комнаты и поиском.
    const lobbyScreen = document.getElementById("lobbyScreen");
    if(!lobbyScreen){
        console.error("lobbyScreen not found");
        return;
    }

    // В лобби готовим список доступных комнат и кнопки подключения, создания и поиска. Строки комнат заполним
    // полученными данными.
    lobbyScreen.innerHTML = `
        <div id="lobby-actions">
            <button type="button" id="searchRoom_Button">Поиск комнаты</button>
            <button type="button" id="createRoom_Button">Создать комнату</button>
        </div>
        <div id="lobby_Table_Container">
            <table id="lobby_Table">
                <thead>
                    <tr>
                        <th>Комната</th>
                        <th>Карта</th>
                        <th>Аккаунт</th>
                        <!--<th><img src="img/lock.png" alt="Lock" style="width: 20px; height: 20px;" /></th> <!-- Замок вместо заголовка -->
                    </tr>
                </thead>
                <tbody>
                    <!-- Данные таблицы будут добавлены динамически с помощью JavaScript -->
                </tbody>
            </table>
		</div>
		<button id="connectRoom_Button">Подключиться</button>
    `;
    document.getElementById("connectRoom_Button").addEventListener("click", connectButton_click);
    document.getElementById("searchRoom_Button").addEventListener("click", () => openRoomDialog("search"));
    document.getElementById("createRoom_Button").addEventListener("click", () => openRoomDialog("create"));
    showLobbyScreen()
    renderLobbyRooms(rooms);
}

// При изменении списка заново создаёт элементы выбора доступных комнат. Значение не возвращает.
export function renderLobbyRooms(rooms = []) {
    // Ответ со списком комнат может прийти уже после перехода к игре. Обновляем только существующую таблицу.
    const body = document.querySelector("#lobby_Table tbody");
    if (!body) return;
    body.replaceChildren();
    // Для каждого стола выясняем, какие из подключённых здесь аккаунтов входят в его состав.
    for (const room of rooms) {
        // accountIDs — номера аккаунтов на этом устройстве.
        const accountIDs = [...new Set((room.accountIDs ?? (room.playerID ? [room.playerID] : [])).map(Number))];
        // accounts — список аккаунтов на устройстве.
        const accounts = getDeviceAccounts();
        // eligible — участники, которых учитываем при проверке.
        const eligible = accountIDs.map(id => accounts.find(account => Number(account.playerID) === id)).filter(Boolean);
        // Строка хранит номер стола отдельно от названия. Совпадающие имена не помешают открыть нужную комнату.
        const row = document.createElement("tr");
        row.dataset.roomId = String(room.id);
        row.dataset.playerIds = eligible.map(account => account.playerID).join(",");
        // В value по очереди берём подпись комнаты, название карты и строку имён. Для каждого аккаунта возвращаем
        // подпись либо номер игрока.
        for (const value of [room.name || room.id, room.map || "—", eligible.map(account => account.label || `Игрок ${account.playerID}`).join(", ") || "—"]) {
            // Значения выводим в отдельных ячейках, чтобы название и карта относились к одному выбранному столу.
            const cell = document.createElement("td");
            cell.textContent = String(value);
            row.appendChild(cell);
        }
        // Выделяем только одну строку. Кнопка входа должна однозначно определить выбранную комнату.
        row.addEventListener("click", () => {
            body.querySelectorAll("tr").forEach(item => item.classList.remove("selected"));
            row.classList.add("selected");
        });
        body.appendChild(row);
    }
    body.querySelector("tr")?.classList.add("selected");
}

// При переходе в лобби переключает видимость экранов. Значение не возвращает.
export function showLobbyScreen(){
    document.getElementById("logo_img").style.height = "34%";
    //document.getElementById("loginScreen").style.top = "50%";
    //document.getElementById("loginScreen").style.bottom = "";
    document.getElementById("loginScreen").style.height = "0%";
    document.getElementById("lobbyScreen").style.height = "60%";
}

// При создании или поиске комнаты строит подходящее окно и настраивает отправку полей. Значение не возвращает.
function openRoomDialog(mode) {
    document.getElementById("roomDialogOverlay")?.remove();
    document.getElementById("roomDialog")?.remove();
    // Пока открыта форма, затемнение отделяет её от списка столов и перехватывает нажатия мимо окна.
    const overlay = document.createElement("div");
    overlay.id = "roomDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    // В одном окне можно либо задать правила нового стола, либо найти существующий.
    const dialog = document.createElement("section");
    dialog.id = "roomDialog";
    dialog.className = "deviceDialog roomDialog";
    // При создании комнаты выводим название, карту, вместимость и пароль. Внутри шаблона Array.from вызывает функцию
    // семь раз. Для индексов от 0 до 6 она возвращает варианты от 2 до 8 мест. По умолчанию выбран индекс 2, то есть
    // 4 места.
    dialog.innerHTML = mode === "create" ? `
        <h2>Создать комнату</h2>
        <label>Название<input id="roomNameInput" maxlength="40" autocomplete="off"></label>
        <label>Карта<select id="roomMapInput" disabled><option value="">Загружаем карты…</option></select></label>
        <label>Количество игроков<select id="roomCapacityInput">${Array.from({length: 7}, (_, i) => `<option value="${i + 2}" ${i === 2 ? "selected" : ""}>${i + 2}</option>`).join("")}</select></label>
        <label>Пароль комнаты (необязательно)<input id="roomPasswordInput" type="password" maxlength="128" autocomplete="new-password"></label>
        <p class="roomDialogMessage" id="roomDialogMessage" role="status"></p>
        <div class="deviceDialogActions"><button type="button" id="roomDialogClose">Отмена</button><button type="button" id="roomCreateSubmit">Создать</button></div>
    ` : `
        <h2>Найти комнату</h2>
        <label>Номер или название<input id="roomSearchInput" maxlength="40" autocomplete="off"></label>
        <p class="roomDialogMessage" id="roomDialogMessage" role="status"></p>
        <div id="roomSearchResults" class="roomSearchResults"></div>
        <div class="deviceDialogActions"><button type="button" id="roomDialogClose">Закрыть</button><button type="button" id="roomSearchSubmit">Искать</button></div>
    `;
    // При закрытии окна комнаты убирает его с затемнением. Значение не возвращает.
    const close = () => { overlay.remove(); dialog.remove(); };
    // Щелчок по фону закрывает окно. Нажатие внутри формы не должно потерять уже введённые данные.
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#roomDialogClose").addEventListener("click", close);
    // Для создания комнаты нужны выбранная карта и число мест. Пароль позволяет ограничить вход.
    if (mode === "create") {
        dialog.querySelector("#roomCreateSubmit").addEventListener("click", () => {
            // В name берём указанное название новой комнаты и убираем лишние пробелы по краям.
            const name = dialog.querySelector("#roomNameInput").value.trim();
            const mapID = dialog.querySelector("#roomMapInput").value;
            // maxPlayers — предел числа игроков в комнате.
            const maxPlayers = Number(dialog.querySelector("#roomCapacityInput").value);
            const password = dialog.querySelector("#roomPasswordInput").value;
            setRoomDialogMessage("");
            // Подсказываем, чего не хватает для создания, прежде чем отправить параметры комнаты.
            if (!name) return setRoomDialogMessage("Введите название комнаты.");
            if (!mapID) return setRoomDialogMessage("Выберите карту.");
            if (!sendtoServer("createRoom", { name, mapID, maxPlayers, password })) setRoomDialogMessage("Нет соединения с сервером.");
        });
    // При поиске достаточно части названия или номера. Пустую строку не отправляем.
    } else {
        // При запуске поиска читает номер или имя комнаты и отправляет запрос. Отдельного значения не возвращает.
        const search = () => {
            const query = dialog.querySelector("#roomSearchInput").value.trim();
            if (!query) return setRoomDialogMessage("Введите номер или название комнаты.");
            dialog.querySelector("#roomSearchResults").replaceChildren();
            setRoomDialogMessage("Ищем комнаты…");
            // Если связь оборвалась, сохраняем запрос в форме для повторного поиска.
            if (!sendtoServer("searchRooms", { query })) setRoomDialogMessage("Нет соединения с сервером.");
        };
        dialog.querySelector("#roomSearchSubmit").addEventListener("click", search);
        // При нажатии клавиши в поиске проверяем Enter, чтобы можно было искать без щелчка по кнопке. Ничего не
        // возвращаем.
        dialog.querySelector("#roomSearchInput").addEventListener("keydown", event => {
            // Клавиша Enter запускает тот же поиск, что и кнопка.
            if (event.key === "Enter") search();
        });
    }
    document.body.append(overlay, dialog);
    // Список доступных карт нужен для создания комнаты, а для поиска можно обойтись без него.
    if (mode === "create") {
        dialog.querySelector("#roomNameInput").focus();
        if (!sendtoServer("requestMapsList")) setRoomDialogMessage("Нет соединения с сервером, чтобы загрузить список карт.");
    }
    else dialog.querySelector("#roomSearchInput").focus();
}

// Когда приходят карты, заполняем список выбора в открытом окне. Результат виден в форме.
window.addEventListener("available-maps", event => {
    // Ответ с картами может ждать одна из двух форм. Обновляем ту, которая сейчас открыта.
    const maps = event.detail?.maps ?? [];
    // createSelect — список выбора для создания комнаты.
    const createSelect = document.querySelector("#roomMapInput");
    const settingsSelect = document.querySelector("#settingsMapInput");
    // В новом столе карту ещё только предстоит выбрать.
    if (createSelect) {
        createSelect.replaceChildren();
        // Если карт нет, объясняем причину пустого списка. Без карты начать игру не получится.
        if (!maps.length) {
            createSelect.add(new Option("Нет доступных карт", ""));
            createSelect.disabled = true;
            setRoomDialogMessage("На сервере пока нет доступных карт.");
        } else {
            createSelect.add(new Option("Выберите карту", ""));
            // Видимое название помогает выбрать, а номер укажет серверу конкретную карту.
            for (const map of maps) createSelect.add(new Option(map.name || ("Карта " + map.id), String(map.id)));
            createSelect.disabled = false;
        }
    }
    // В настройках существующей комнаты запоминаем текущую карту перед заменой списка.
    if (settingsSelect) {
        const selectedName = settingsSelect.dataset.selectedName;
        settingsSelect.replaceChildren();
        if (!maps.length) settingsSelect.add(new Option("Нет доступных карт", ""));
        else if (!maps.some(map => String(map.name) === String(selectedName))) settingsSelect.add(new Option("Выберите карту", ""));
        // После загрузки снова отмечаем прежнюю карту. Простое открытие настроек не должно менять выбор.
        for (const map of maps) {
            const option = new Option(map.name || ("Карта " + map.id), String(map.id));
            settingsSelect.add(option);
            if (String(map.name) === String(selectedName)) option.selected = true;
        }
    }
});

// После ответа сервера показывает подсказку в открытом окне комнаты. Значение не возвращает.
function setRoomDialogMessage(text) {
    // Ошибку показываем рядом с действием, которое нужно исправить.
    const message = document.querySelector("#roomDialogMessage");
    if (message) message.textContent = text;
}

// Когда сервер нашёл комнаты, показывает их и добавляет возможность вступить. Значение не возвращает.
function renderRoomSearchResults(rooms = []) {
    // В list находим область, где будут показаны результаты последнего поиска комнат.
    const list = document.querySelector("#roomSearchResults");
    // При закрытом окне результаты опоздавшего поиска уже не нужны.
    if (!list) return;
    list.replaceChildren();
    setRoomDialogMessage(rooms.length ? `Найдено комнат: ${rooms.length}` : "Свободных комнат по этому запросу не найдено.");
    // Для каждого найденного стола показываем отдельное действие вступления.
    for (const room of rooms) {
        // Создаём в card отдельный блок для найденной комнаты и кнопки вступления в неё.
        const card = document.createElement("div");
        card.className = "roomSearchResult";
        // В details создаём строку, куда поместим описание найденной комнаты.
        const details = document.createElement("span");
        details.textContent = `${room.name} · №${room.id} · ${room.playersCount}/${room.maxPlayers} игроков · ${room.map || "карта не указана"} · ${room.hasPassword ? "с паролем" : "без пароля"}`;
        // Кнопка связана именно с этой найденной комнатой. Пароль спрашиваем только для закрытого стола.
        const join = document.createElement("button");
        join.type = "button";
        join.textContent = "Войти";
        // По кнопке вступления собираем номер комнаты и нужный пароль. Результат запроса придёт отдельно.
        join.addEventListener("click", () => {
            const password = room.hasPassword ? window.prompt(`Введите пароль комнаты «${room.name}»`) : "";
            // Отмена ввода не означает попытку войти с пустым паролем.
            if (password === null) return;
            if (!sendtoServer("joinRoom", { roomID: room.id, password })) setRoomDialogMessage("Нет соединения с сервером.");
        });
        card.append(details, join);
        list.appendChild(card);
    }
}

// Результаты поиска и ошибки комнаты могут прийти в разное время. Показываем их только в открытой форме.
window.addEventListener("room-search-results", event => renderRoomSearchResults(event.detail?.rooms ?? []));
// При отказе сервера передаём причину открытому окну комнаты. Ничего не возвращаем.
window.addEventListener("room-action-error", event => {
    if (document.getElementById("roomDialog")) setRoomDialogMessage(event.detail?.text ?? "Не удалось выполнить действие.");
    else window.dispatchEvent(new CustomEvent("device-account-error", { detail: event.detail?.text }));
});
// По нажатию подключения берёт выбранную комнату и запрашивает вход в неё. Значение не возвращает.
function connectButton_click() {
    // Без выбранной строки невозможно определить, к какому столу подключаться.
    const selectedRow = document.querySelector("#lobby_Table tbody tr.selected");

    if (!selectedRow) {
        console.log("No room selected");
        return;
    }

    // Для входа берём постоянный номер выбранного стола и основную учётную запись устройства.
    const roomID = selectedRow.dataset.roomId;
    const playerID = getPrimaryDeviceAccountID();
    console.log("Selected room:", roomID);
    if (playerID) sendtoServer("connectRoom", {roomID: roomID}, playerID);
}
