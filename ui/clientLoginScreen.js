import { sendtoServer, getDeviceAccounts, getPrimaryDeviceAccountID } from "../clientNetwork.js";

let authMode = "login";


export function createLoginScreen(){

    const loginScreen = document.getElementById("loginScreen");
    if(!loginScreen){
        console.error("loginScreen not found");
        return;
    }

    authMode = "login";
    renderAuthForm();
    showLoginScreen()

}

function renderAuthForm() {
    const loginScreen = document.getElementById("loginScreen");
    if (!loginScreen) return;
    const registering = authMode === "register";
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
    if (registering) {
        document.getElementById("register_button").addEventListener("click", registerBtn_click);
        document.getElementById("backToLogin_button").addEventListener("click", () => {
            authMode = "login";
            renderAuthForm();
        });
    } else {
        document.getElementById("login_button").addEventListener("click", loginBtn_click);
        document.getElementById("openRegister_button").addEventListener("click", () => {
            authMode = "register";
            renderAuthForm();
        });
    }
}

window.addEventListener("auth-message", event => {
    const message = document.getElementById("auth_message");
    if (message) message.textContent = event.detail?.text ?? "";
    if (message) message.classList.toggle("error", Boolean(event.detail?.error));
});

export function showLoginScreen(){
    document.getElementById("logo_img").style.height = "40%";
    document.getElementById("loginScreen").style.height = "50%";
    document.getElementById("lobbyScreen").style.height = "0%";
}


function loginBtn_click(){
    let login = document.getElementById("login_input").value;
    let password = document.getElementById("password_input").value;
    if (!login || !password) return;
    setAuthMessage("");
    loginOnServer(login, password);
}

function registerBtn_click() {
    const login = document.getElementById("login_input").value.trim();
    const name = document.getElementById("name_input").value.trim();
    const password = document.getElementById("password_input").value;
    const confirmation = document.getElementById("confirm_password_input").value;
    if (!login || !name || !password || !confirmation) return setAuthMessage("Заполните все поля.", true);
    if (password !== confirmation) return setAuthMessage("Пароли не совпадают.", true);
    if (password.length < 8) return setAuthMessage("Пароль должен содержать не менее 8 символов.", true);
    setAuthMessage("");
    if (!sendtoServer("newClientRegistration", { login, name, password })) {
        setAuthMessage("Нет соединения с сервером. Попробуйте ещё раз.", true);
    }
}

function setAuthMessage(text, error = false) {
    const message = document.getElementById("auth_message");
    if (!message) return;
    message.textContent = text;
    message.classList.toggle("error", error);
}

function loginOnServer(login, password) {
    let dataToSend = {login: login, password: password };
    sendtoServer("loginOnServer", dataToSend);
}




export function createLobbyScreen(rooms = []){
    const lobbyScreen = document.getElementById("lobbyScreen");
    if(!lobbyScreen){
        console.error("lobbyScreen not found");
        return;
    }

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

export function renderLobbyRooms(rooms = []) {
    const body = document.querySelector("#lobby_Table tbody");
    if (!body) return;
    body.replaceChildren();
    for (const room of rooms) {
        const accountIDs = [...new Set((room.accountIDs ?? (room.playerID ? [room.playerID] : [])).map(Number))];
        const accounts = getDeviceAccounts();
        const eligible = accountIDs.map(id => accounts.find(account => Number(account.playerID) === id)).filter(Boolean);
        const row = document.createElement("tr");
        row.dataset.roomId = String(room.id);
        row.dataset.playerIds = eligible.map(account => account.playerID).join(",");
        for (const value of [room.name || room.id, room.map || "—", eligible.map(account => account.label || `Игрок ${account.playerID}`).join(", ") || "—"]) {
            const cell = document.createElement("td");
            cell.textContent = String(value);
            row.appendChild(cell);
        }
        row.addEventListener("click", () => {
            body.querySelectorAll("tr").forEach(item => item.classList.remove("selected"));
            row.classList.add("selected");
        });
        body.appendChild(row);
    }
    body.querySelector("tr")?.classList.add("selected");
}

export function showLobbyScreen(){
    document.getElementById("logo_img").style.height = "34%";
    //document.getElementById("loginScreen").style.top = "50%";
    //document.getElementById("loginScreen").style.bottom = "";
    document.getElementById("loginScreen").style.height = "0%";
    document.getElementById("lobbyScreen").style.height = "60%";
}

function openRoomDialog(mode) {
    document.getElementById("roomDialogOverlay")?.remove();
    document.getElementById("roomDialog")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "roomDialogOverlay";
    overlay.className = "deviceDialogOverlay";
    const dialog = document.createElement("section");
    dialog.id = "roomDialog";
    dialog.className = "deviceDialog roomDialog";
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
    const close = () => { overlay.remove(); dialog.remove(); };
    overlay.addEventListener("click", close);
    dialog.addEventListener("click", event => event.stopPropagation());
    dialog.querySelector("#roomDialogClose").addEventListener("click", close);
    if (mode === "create") {
        dialog.querySelector("#roomCreateSubmit").addEventListener("click", () => {
            const name = dialog.querySelector("#roomNameInput").value.trim();
            const mapID = dialog.querySelector("#roomMapInput").value;
            const maxPlayers = Number(dialog.querySelector("#roomCapacityInput").value);
            const password = dialog.querySelector("#roomPasswordInput").value;
            setRoomDialogMessage("");
            if (!name) return setRoomDialogMessage("Введите название комнаты.");
            if (!mapID) return setRoomDialogMessage("Выберите карту.");
            if (!sendtoServer("createRoom", { name, mapID, maxPlayers, password })) setRoomDialogMessage("Нет соединения с сервером.");
        });
    } else {
        const search = () => {
            const query = dialog.querySelector("#roomSearchInput").value.trim();
            if (!query) return setRoomDialogMessage("Введите номер или название комнаты.");
            dialog.querySelector("#roomSearchResults").replaceChildren();
            setRoomDialogMessage("Ищем комнаты…");
            if (!sendtoServer("searchRooms", { query })) setRoomDialogMessage("Нет соединения с сервером.");
        };
        dialog.querySelector("#roomSearchSubmit").addEventListener("click", search);
        dialog.querySelector("#roomSearchInput").addEventListener("keydown", event => {
            if (event.key === "Enter") search();
        });
    }
    document.body.append(overlay, dialog);
    if (mode === "create") {
        dialog.querySelector("#roomNameInput").focus();
        if (!sendtoServer("requestMapsList")) setRoomDialogMessage("Нет соединения с сервером, чтобы загрузить список карт.");
    }
    else dialog.querySelector("#roomSearchInput").focus();
}

window.addEventListener("available-maps", event => {
    const maps = event.detail?.maps ?? [];
    const createSelect = document.querySelector("#roomMapInput");
    const settingsSelect = document.querySelector("#settingsMapInput");
    if (createSelect) {
        createSelect.replaceChildren();
        if (!maps.length) {
            createSelect.add(new Option("Нет доступных карт", ""));
            createSelect.disabled = true;
            setRoomDialogMessage("На сервере пока нет доступных карт.");
        } else {
            createSelect.add(new Option("Выберите карту", ""));
            for (const map of maps) createSelect.add(new Option(map.name || ("Карта " + map.id), String(map.id)));
            createSelect.disabled = false;
        }
    }
    if (settingsSelect) {
        const selectedName = settingsSelect.dataset.selectedName;
        settingsSelect.replaceChildren();
        if (!maps.length) settingsSelect.add(new Option("Нет доступных карт", ""));
        else if (!maps.some(map => String(map.name) === String(selectedName))) settingsSelect.add(new Option("Выберите карту", ""));
        for (const map of maps) {
            const option = new Option(map.name || ("Карта " + map.id), String(map.id));
            settingsSelect.add(option);
            if (String(map.name) === String(selectedName)) option.selected = true;
        }
    }
});

function setRoomDialogMessage(text) {
    const message = document.querySelector("#roomDialogMessage");
    if (message) message.textContent = text;
}

function renderRoomSearchResults(rooms = []) {
    const list = document.querySelector("#roomSearchResults");
    if (!list) return;
    list.replaceChildren();
    setRoomDialogMessage(rooms.length ? `Найдено комнат: ${rooms.length}` : "Свободных комнат по этому запросу не найдено.");
    for (const room of rooms) {
        const card = document.createElement("div");
        card.className = "roomSearchResult";
        const details = document.createElement("span");
        details.textContent = `${room.name} · №${room.id} · ${room.playersCount}/${room.maxPlayers} игроков · ${room.map || "карта не указана"} · ${room.hasPassword ? "с паролем" : "без пароля"}`;
        const join = document.createElement("button");
        join.type = "button";
        join.textContent = "Войти";
        join.addEventListener("click", () => {
            const password = room.hasPassword ? window.prompt(`Введите пароль комнаты «${room.name}»`) : "";
            if (password === null) return;
            if (!sendtoServer("joinRoom", { roomID: room.id, password })) setRoomDialogMessage("Нет соединения с сервером.");
        });
        card.append(details, join);
        list.appendChild(card);
    }
}

window.addEventListener("room-search-results", event => renderRoomSearchResults(event.detail?.rooms ?? []));
window.addEventListener("room-action-error", event => {
    if (document.getElementById("roomDialog")) setRoomDialogMessage(event.detail?.text ?? "Не удалось выполнить действие.");
    else window.dispatchEvent(new CustomEvent("device-account-error", { detail: event.detail?.text }));
});
function connectButton_click() {
    const selectedRow = document.querySelector("#lobby_Table tbody tr.selected");

    if (!selectedRow) {
        console.log("No room selected");
        return;
    }

    const roomID = selectedRow.dataset.roomId;
    const playerID = getPrimaryDeviceAccountID();
    console.log("Selected room:", roomID);
    if (playerID) sendtoServer("connectRoom", {roomID: roomID}, playerID);
}
