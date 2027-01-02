/** What a friend types in to join, for each game the app can make a server for. */
export interface Game {
  id: string;
  name: string;
  /** The words on the note you send, with made-up values. */
  send: [label: string, value: string][];
  how: string;
  download: string;
  /** False while nobody has seen its server start. */
  tried: boolean;
}

const ADDRESS = "203.0.113.7";
const far = (port: string) => `${ADDRESS}:${port}`;
const secret: [string, string] = ["Password", "purple-otter"];

export const GAMES: Game[] = [
  { id: "minecraft", name: "Minecraft", send: [["Address", far("50123")]], how: "Multiplayer, then Add Server. Friends on phones get an address and a port.", download: "about 50 MB", tried: true },
  { id: "valheim", name: "Valheim", send: [["Join code", "482 913"], secret], how: "Join Game, then Join by Code.", download: "2 GB", tried: true },
  { id: "terraria", name: "Terraria", send: [["Address", ADDRESS], ["Port", "50124"], secret], how: "Multiplayer, then Join via IP. Computers only.", download: "60 MB", tried: true },
  { id: "core-keeper", name: "Core Keeper", send: [["Game ID", "k7Qm2xVb9TzR4s"]], how: "Join Game, then paste the Game ID.", download: "500 MB", tried: true },
  { id: "palworld", name: "Palworld", send: [["Address", far("50125")], secret], how: "Join Multiplayer Game, with the address at the bottom.", download: "5.4 GB", tried: true },
  { id: "rust", name: "Rust", send: [["Console", `connect ${far("50126")}`]], how: "Press F1, paste the line and press Enter.", download: "6 GB", tried: true },
  { id: "v-rising", name: "V Rising", send: [["Address", far("50127")], secret], how: "Play, Online Play, then Direct Connect.", download: "2 GB", tried: true },
  { id: "project-zomboid", name: "Project Zomboid", send: [["Address", ADDRESS], ["Port", "50128"], secret], how: "Join, then fill in the address, the port and the password.", download: "6.9 GB", tried: true },
  { id: "avorion", name: "Avorion", send: [["Address", far("50129")], secret], how: "Multiplayer, then Join via IP.", download: "140 MB", tried: true },
  { id: "necesse", name: "Necesse", send: [["Address", ADDRESS], ["Port", "50142"], secret], how: "Multiplayer, then Add server.", download: "80 MB", tried: true },
  { id: "vintage-story", name: "Vintage Story", send: [["Address", far("50143")], secret], how: "Multiplayer, then Add New Server.", download: "100 MB", tried: true },
  { id: "barotrauma", name: "Barotrauma", send: [["Address", far("50144")], secret], how: "Server browser, then Direct Join.", download: "80 MB", tried: true },
  { id: "mindustry", name: "Mindustry", send: [["Address", far("50145")]], how: "Play, Join Game, then Add Server. This game has no password.", download: "70 MB", tried: true },
  { id: "luanti", name: "Luanti", send: [["Address", ADDRESS], ["Port", "50146"], secret], how: "Join Game, type any name and the password, then press Login. The game is free and much like Minecraft.", download: "50 MB", tried: true },
  { id: "wreckfest", name: "Wreckfest", send: [["Address", far("50130")], secret], how: "Add the address to Favorites in Steam’s Game Servers window.", download: "6 GB", tried: false },
  { id: "abiotic-factor", name: "Abiotic Factor", send: [["Address", far("50131")], secret], how: "Enter the Facility, Join a Server, then Direct Connect.", download: "3.2 GB", tried: true },
  { id: "garrys-mod", name: "Garry’s Mod", send: [["Console", `password purple-otter; connect ${far("50132")}`]], how: "Open the developer console and paste the line.", download: "6.7 GB", tried: true },
  { id: "counter-strike-source", name: "Counter-Strike: Source", send: [["Console", `password purple-otter; connect ${far("50133")}`]], how: "Open the developer console and paste the line.", download: "2.3 GB", tried: true },
  { id: "left-4-dead-2", name: "Left 4 Dead 2", send: [["Console", `password purple-otter; connect ${far("50147")}`]], how: "Open the developer console and paste the line.", download: "4.7 GB", tried: true },
  { id: "half-life-2-deathmatch", name: "Half-Life 2: Deathmatch", send: [["Console", `password purple-otter; connect ${far("50148")}`]], how: "Open the developer console and paste the line.", download: "400 MB", tried: true },
  { id: "day-of-defeat-source", name: "Day of Defeat: Source", send: [["Console", `password purple-otter; connect ${far("50149")}`]], how: "Open the developer console and paste the line.", download: "850 MB", tried: true },
  { id: "teamspeak", name: "TeamSpeak 6", send: [["Address", far("50134")], secret], how: "Voice chat for your group. Connect with the address.", download: "20 MB", tried: true },
  { id: "enshrouded", name: "Enshrouded", send: [["Address", far("50135")], secret], how: "Add the address to Favorites in Steam’s Game Servers window.", download: "7.8 GB", tried: true },
  { id: "the-forest", name: "The Forest", send: [["Address", far("50136")], secret], how: "Add the address to Favorites in Steam’s Game Servers window.", download: "1.8 GB", tried: true },
  { id: "sons-of-the-forest", name: "Sons of the Forest", send: [["Address", far("50137")], secret], how: "Multiplayer, Join, then Direct at the bottom.", download: "3.4 GB", tried: true },
  { id: "satisfactory", name: "Satisfactory", send: [["Address", ADDRESS], ["Port", "50138"]], how: "Server Manager, then Add Server.", download: "15 GB", tried: false },
  { id: "team-fortress-2", name: "Team Fortress 2", send: [["Console", `password purple-otter; connect ${far("50139")}`]], how: "Open the developer console and paste the line.", download: "14 GB", tried: false },
  { id: "ark-se", name: "ARK: Survival Evolved", send: [["Server name", "Friday Crew"], secret], how: "Join ARK, then search for the server’s name.", download: "21 GB", tried: false },
  { id: "ark-sa", name: "ARK: Survival Ascended", send: [["Console", `open ${far("50140")}?password=purple-otter`]], how: "Paste the line into the game’s console.", download: "14 GB", tried: false },
  { id: "7-days-to-die", name: "7 Days to Die", send: [["Address", ADDRESS], ["Port", "50141"], secret], how: "Join a Game, then Connect to IP.", download: "16 GB", tried: false },
  { id: "farming", name: "Farming Simulator 17–25", send: [["Farm name", "Friday Crew"], secret], how: "Search for the farm’s name. The server needs its own bought copy of the game.", download: "none", tried: false },
];
