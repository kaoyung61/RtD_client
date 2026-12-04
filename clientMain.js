console.log("version alpha");

import { connectToServer } from "./clientNetwork.js";
import { initDeviceMenu } from "./ui/clientShell.js";
initDeviceMenu();
setTimeout(() => {connectToServer();}, 1500);








