// Адреса сервера. Вверху включён вариант для игры через интернет, ниже оставлены отключённые строки для запуска
// на своём компьютере.
//for internet
// SERVER_HTTP хранит адрес HTTP-обработчика. Игровые сообщения в clientNetwork.js идут через SERVER_SOCKET.
export const SERVER_HTTP = "https://rtd-b8p7.onrender.com/api/game";
// SERVER_SOCKET хранит адрес постоянного соединения. По нему клиент получает события без перезагрузки страницы.
export const SERVER_SOCKET = "wss://rtd-b8p7.onrender.com";



// for local testing
//export const SERVER_HTTP = "http://localhost:10000/api/game";
//export const SERVER_SOCKET = "ws://localhost:10000";


