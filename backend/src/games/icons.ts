import fsp from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env";

/**
 * The games' own icons, fetched from their makers' pages and kept here.
 *
 * They are not part of this program: they belong to the games' makers, so each
 * copy of the program gets them for itself the first time they are looked at.
 * Without internet the pictures drawn in the panel take their place.
 *
 * Only what is listed here is ever fetched. Whoever asks gives a name, not an
 * address.
 */

/** What Steam shows in a player's library, by the game's number there. */
const steam = (app: number, hash: string) =>
  `https://shared.fastly.steamstatic.com/community_assets/images/apps/${app}/${hash}.ico`;

export const ICONS: Record<string, string> = {
  "minecraft": "https://www.minecraft.net/etc.clientlibs/minecraftnet/clientlibs/clientlib-site/resources/android-icon-192x192.png",
  "valheim": steam(892970, "e63a5c06f103cef62c44a492c48af7d0118c9421"),
  "terraria": steam(105600, "a4ce7b163832f35ffcbf560ca40974bccd5d4cd5"),
  "core-keeper": steam(1621690, "61ad6cf2936a000a8f004cef2d4b790e76407538"),
  "palworld": steam(1623730, "22a20bdaa6d782f60caa45eb7b02fc2411dcd988"),
  "ark-survival-ascended": steam(2399830, "3c1546488725d43835e3a05645d3072e99e0c621"),
  "ark-survival-evolved": steam(346110, "dac744aa968646e803f73db3f47829ea6508e706"),
  "rust": steam(252490, "acf87ad23570b3c81f8c9cfc19544a07edd8b632"),
  "7-days-to-die": steam(251570, "01840052e8bc61931392423adcd4912262b2ce54"),
  "farming-simulator-25": steam(2300320, "eed36670b4a48ff1517255277bdae1830b17b8d6"),
  "farming-simulator-22": steam(1248130, "5de64a809089c37cf9b2ac499468bec32e4b3b05"),
  "farming-simulator-19": steam(787860, "ae9615eb4e9181b8df95b875a6c32e4bba70f30c"),
  "farming-simulator-17": steam(447020, "c4c17e153ae3b515a214e0a903a72d7dd33ef5f7"),
  "teamspeak": "https://teamspeak.com/user/themes/teamspeak/images/favicon.png",
  "atlas": steam(834910, "020fbbce077387dc8bf6d45ac30ac3f8f9b946d8"),
  "scum": steam(513710, "960a5d5c5b6dc60226b3a52954990269919261ed"),
  "conan-exiles": steam(440900, "5a86306c8f4a7ff2b0873fcc90696e501ce2f6a3"),
  "enshrouded": steam(1203620, "b51ff4aa19722a1f3587b35f37f590a998f36a9a"),
  "v-rising": steam(1604030, "fc695ff131562610f3f853256a2b10b8bbfde717"),
  "sons-of-the-forest": steam(1326470, "a1b0a6604ddae05512fc53d930838466784d4f3c"),
  "the-forest": steam(242760, "e32c68d02e346fe27b0ac7671fc3b5c9ebf031af"),
  "project-zomboid": steam(108600, "b8036444b2a8889663bc232c142ac888e8353415"),
  "icarus": steam(1149460, "24ac9c2093ade52e9a3e15af217f377dc3eed1ad"),
  "abiotic-factor": steam(427410, "8946b7b06708118a53ec49336aa25819ae08f747"),
  "the-isle": steam(376210, "dcc409f581316cdb0deb73f8bcc5202d32edaee8"),
  "soulmask": steam(2646460, "05ae5035124b03ce93caf38afa4e3b35d7b2b455"),
  "myth-of-empires": steam(1371580, "23c1139c3cb1eac52e1530697256ab510d99d483"),
  "last-oasis": steam(903950, "2b68ae8d70a9cc37f530eb6ff357805ab922d8fb"),
  "don-t-starve-together": steam(322330, "5176d189ff929acc8d29a2e5f0466e18798db436"),
  "unturned": steam(304930, "7500f9e8568184afab30645d9fb0d18cdb4100fb"),
  "vein": steam(1857950, "b5de75f7c5f84027200fdafe0483caaeb80f7dbe"),
  "runescape-dragonwilds": steam(1374490, "8fd9d936c9900ff18eef407ae208b8557c8ab517"),
  "the-lord-of-the-rings-return-to-moria": steam(2933130, "b3ce224943edef3ce697d513e211c71d70a68c23"),
  "dayz": steam(221100, "f8c16699ed5ce1cc8aa9b15ed3fdd66553fce2bf"),
  "rust-console-edition": steam(252490, "acf87ad23570b3c81f8c9cfc19544a07edd8b632"),
  "ark-survival-of-the-fittest": steam(407530, "925cc3cf16abbf5149d2d23f5c5f922c45f87c73"),
  "pixark": steam(593600, "4396246b6c76653d8f44339e9528438229a0f652"),
  "path-of-titans": "https://pathoftitans.com/pot/images/icon.png",
  "subsistence": steam(418030, "bcacfec2c9cc86b66c7792590644aa66225c408e"),
  "dead-matter": steam(2184150, "85ae7955029c2448d05ddf9a1f39ef1b7431d81e"),
  "dysterra": steam(1527890, "bc7c65f6b2cad5d6613203010d895eef585b6606"),
  "bellwright": steam(1812450, "75891b0d8d000dddd53d8828005696cf0696427b"),
  "dark-and-light": steam(529180, "ae63227e1ec5f71672e7300bbe4eebe0d8b5c9c3"),
  "citadel-forged-with-fire": steam(487120, "d9ea7508dd7249020d9b55cd80eca09e46ca784a"),
  "outpost-zero": steam(677480, "4b1aa149021086574be6abc51ef5cdf7a1282b9d"),
  "voyagers-of-nera": steam(2686630, "47a9dbbed3c1fc6eefa9aaaf940fbec654fa9041"),
  "starrupture": steam(1631270, "470e6b7296035ca798311e38232d938736674aba"),
  "dune-awakening": steam(1172710, "9fbe0e4bb8342cd776184e823fa660adcc04df1e"),
  "windrose": steam(3041230, "f8ae552a1c3eb4a6d3015867a6a4a64c02b9cd8d"),
  "echoes-of-elysium": steam(2644050, "e97e3f482d0786b7f7eddc0677da005fd594b006"),
  "guardians-of-the-wild-sky": steam(1579420, "b45533317b3bb511f787255f4356a6ff214c5cb7"),
  "aloft": steam(1660080, "13fbd88b01e303acf6a8ec6dbe3baf11041e4180"),
  "wardens-of-avalon": steam(2409660, "6e67d42f3a9e6157108424544e6397dfd8b6a9d8"),
  "minecraft-bedrock": "https://www.minecraft.net/etc.clientlibs/minecraftnet/clientlibs/clientlib-site/resources/android-icon-192x192.png",
  "satisfactory": steam(526870, "b830a7fe1880ee85614322be91d9903078708945"),
  "factorio": steam(427520, "bcbf4ca8e6be3f0222e257396c8ba7dbc6caca29"),
  "space-engineers": steam(244850, "c660a58510d328f0d5afdbda414fc86df9ca748f"),
  "astroneer": steam(361420, "4988749c9eac9dffec5ef052bec757b4d3aa2bf0"),
  "eco": steam(382310, "3d05e5e79485472dd30737faaf4bae29ed03ee02"),
  "empyrion-galactic-survival": steam(383120, "1c45c3bdade43a2af61b8ef75070956b0b76ea7b"),
  "avorion": steam(445220, "ad9df667e6b150cd852b57f2daebec21edfbb06d"),
  "necesse": steam(1169040, "ce93abd88b3bf1f6574b7ca2ebbefdc3bc2b6d12"),
  "vintage-story": "https://media.vintagestory.at/monthly_2019_07/android-chrome-192x192.png",
  "barotrauma": steam(602960, "3b1cb4f101280f29aa78f49dc1f48c4b5d2754aa"),
  "mindustry": steam(1127400, "f519c34b9f3bd1983d224d3a2b6c2a60cf962211"),
  "luanti": "https://www.luanti.org/favicon.ico",
  "starbound": steam(211820, "86f1307815556c533a7dbb316397c8fcfb4af178"),
  "hytale": "https://hytale.com/images/apple-touch-icon.png",
  "medieval-engineers": steam(333950, "c158ac01b324da9175e39894ce218c3618c8bc77"),
  "craftopia": steam(1307550, "b6eabc569cbd4aef7355abca16037d5c20b0f755"),
  "ylands": steam(298610, "eba9febdba295893ba7f295e1d2c8b0e1ee88fcb"),
  "arma-reforger": steam(1874880, "f2e50077e3e4f27253efb584f29bb1455c280d8d"),
  "counter-strike-source": steam(240, "ea4cb35069726b8dd6dcad1be93d119dcbf4977d"),
  "team-fortress-2": steam(440, "f568912870a4684f9ec76277a1a404dda6bab213"),
  "garry-s-mod": steam(4000, "68078a0db9730232d72798ff40edda3fa38c512c"),
  "left-4-dead-2": steam(550, "1a8d50f6078b5d023582ea1793b0e53813d57b7f"),
  "half-life-2-deathmatch": steam(320, "dddaffd2724873ff767b211b26f17c822c3eea30"),
  "day-of-defeat-source": steam(300, "8d7526d3efee56ac45b70fb4a73c749bf5824e56"),
  "killing-floor-2": steam(232090, "98ab6d7da74551839cba1896f012f5e7398072a8"),
  "mordhau": steam(629760, "1ce1643c91aa49fee0b63c68f8fb56f8a08d540b"),
  "fivem": "https://fivem.net/favicon.png",
  "redm": "https://redm.net/favicon.png",
  "arma-3": steam(107410, "06ec25998633d10a2b503de42648b47c94baa215"),
  "red-orchestra-2": steam(35450, "968db8c719c965fdc9ba37fe8dfabc0f7698c6fc"),
  "hell-let-loose": steam(686810, "ff6cb9cead3dd68eb9f67bab6612abacde0c23d9"),
  "83": steam(1059220, "66f9805dc09334fe57b5744065cec44d819cb186"),
  "arma-2-operation-arrowhead": steam(33930, "46fbb4263cc8ab442cd939c5434d05b49d9d945f"),
  "chivalry-2": steam(1824220, "3b7a80c64e4aa5647a929a02deb97d51387315ee"),
  "duckside": steam(2682580, "f51677b797a589fa03a29572c16dba95be785c0d"),
  "leap": steam(906930, "d832c2f99a7c77f56b4f3262bc07f7d40c593b88"),
  "operation-harsh-doorstop": steam(736590, "304c2a17ff96e09a88c56d20359e77af0d3c9336"),
  "sniper-elite-resistance": steam(2169200, "b08eea1b9065bffc23ed041fa1580c8a2041b94a"),
  "euro-truck-simulator-2": steam(227300, "5daee883eed0789df7a96d8ffe89def35edc1431"),
  "american-truck-simulator": steam(270880, "bb3d5e390828e6acd0424566d77446b592d066b1"),
  "wreckfest": steam(228380, "ee8be8f5d1185588eb91dabead08fc20071fa02a"),
  "assetto-corsa-competizione": steam(805550, "b37fb9f7534d471eb5e8e40fcd99a2a31003104f"),
};

export interface Icon {
  type: string;
  data: Buffer;
}

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
/** Not asked again at every look while the machine is offline. */
const RETRY_AFTER_MS = 60_000;

/** By what is in the file, since what the server calls it may be wrong. */
export function imageType(data: Buffer): string | null {
  if (data.length < 8) return null;
  if (data.readUInt32BE(0) === 0x89504e47) return "image/png";
  if (data.readUInt32BE(0) === 0x00000100) return "image/x-icon";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  return null;
}

const iconFile = (slug: string) => path.join(env.dataDir, "game-icons", slug);

async function download(slug: string): Promise<Icon> {
  // No redirects: these addresses are known, and one that moved may lead anywhere.
  const res = await fetch(ICONS[slug], {
    headers: { "User-Agent": "mc-dashboard" },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok || Number(res.headers.get("content-length")) > MAX_BYTES) throw new Error(`HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const type = imageType(data);
  if (!type || data.length > MAX_BYTES) throw new Error("not an icon");
  const file = iconFile(slug);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // Under another name first: a half-written icon would stay broken for good.
  await fsp.writeFile(`${file}.part`, data);
  await fsp.rename(`${file}.part`, file);
  return { type, data };
}

const underway = new Map<string, Promise<Icon | null>>();
const failedAt = new Map<string, number>();

/** The icon of a game in the catalogue, or null if there is none to be had. */
export async function gameIcon(slug: string): Promise<Icon | null> {
  if (!Object.hasOwn(ICONS, slug)) return null;
  const kept = await fsp.readFile(iconFile(slug)).catch(() => null);
  const type = kept && imageType(kept);
  if (type) return { type, data: kept };
  if (Date.now() - (failedAt.get(slug) ?? -Infinity) < RETRY_AFTER_MS) return null;

  let load = underway.get(slug);
  if (!load) {
    load = download(slug)
      .catch(() => {
        failedAt.set(slug, Date.now());
        return null;
      })
      .finally(() => underway.delete(slug));
    underway.set(slug, load);
  }
  return load;
}
