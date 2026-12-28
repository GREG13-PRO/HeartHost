import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { useEffect, useRef, useState } from "react";
import SplitText from "./bits/SplitText";
import SpotlightCard from "./bits/SpotlightCard";
import { GAMES } from "./games";
import asleep900 from "./assets/asleep-900.webp";
import asleep1600 from "./assets/asleep-1600.webp";
import choice900 from "./assets/choice-900.webp";
import choice1600 from "./assets/choice-1600.webp";
import games900 from "./assets/games-900.webp";
import games1600 from "./assets/games-1600.webp";
import home900 from "./assets/home-900.webp";
import home1600 from "./assets/home-1600.webp";
import invite900 from "./assets/invite-900.webp";
import invite1600 from "./assets/invite-1600.webp";
import logo from "./assets/logo.svg";
import world3d from "./assets/world-3d.webp";
import worldMap from "./assets/world-map.webp";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const REPO = "https://github.com/GREG13-PRO/HeartHost";
const DOWNLOAD = `${REPO}/releases/latest`;
const CALM = "(prefers-reduced-motion: reduce)";

function Cube({ size = 28 }: { size?: number }) {
  return <img src={logo} alt="" width={size} height={size} />;
}

const CHAT: [who: string, text: string][] = [
  ["Mia", "so who’s hosting tonight?"],
  ["Leo", "not me"],
  ["Sam", "last time my server ran out"],
  ["you", "I’ll do it"],
  ["you", "ok it’s up, here’s the address"],
  ["Mia", "wait already??"],
];

function Hero() {
  const chat = useRef<HTMLOListElement>(null);
  useGSAP(
    () => {
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("li", { autoAlpha: 0, y: 18, scale: 0.94, duration: 0.45, ease: "back.out(1.5)", stagger: 0.75, delay: 0.6 });
      });
    },
    { scope: chat },
  );
  return (
    <section className="hero" aria-labelledby="title">
      <div className="hero-say">
        <h1 id="title" aria-label="Your own game server on your own PC">
          <span aria-hidden="true">
            <SplitText tag="span" text="Your own game server" splitType="words" mask delay={70} duration={0.8} textAlign="left" trigger="load" />
            <SplitText tag="span" className="pale" text="on your own PC" splitType="words" mask delay={70} duration={0.8} textAlign="left" trigger="load" />
          </span>
        </h1>
        <p>A few clicks, one address, and your friends are in. No monthly rent and no command line.</p>
        <a className="button on-purple" href={DOWNLOAD}>Download for Windows</a>
        <small>Free and open source</small>
      </div>
      <div className="hero-chat">
        <ol ref={chat} aria-label="A group chat">
          {CHAT.map(([who, text], i) => (
            <li key={text} className={who === "you" ? "mine" : undefined}>
              {who !== "you" && CHAT[i - 1]?.[0] !== who && <b>{who}</b>}
              <span>{text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const EVENING = [
  { time: "19:02", title: "Pick a game", text: "Every game Hearthost can make a server for is on one page.", small: games900, large: games1600, alt: "The list of games in Hearthost" },
  { time: "19:03", title: "Give it a name", text: "The rest is chosen for you. Hearthost downloads the server, and Java too if it’s Minecraft.", small: choice900, large: choice1600, alt: "Making a Minecraft server for computers and phones together" },
  { time: "19:08", title: "Send the address", text: "Friends far away get a free public address through playit.gg, so your router stays as it is.", small: invite900, large: invite1600, alt: "The addresses to copy and send to friends" },
  { time: "20:30", title: "Play", text: "See who’s in, save a copy of the world, and restart when you need to.", small: home900, large: home1600, alt: "The page of a running server with three players" },
  { time: "00:40", title: "Everyone’s gone, so it sleeps", text: "Ten empty minutes later the server saves, closes and gives the memory back. It wakes when a friend tries to join.", small: asleep900, large: asleep1600, alt: "A server that is asleep and starts when somebody joins" },
];

function Evening() {
  const root = useRef<HTMLElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(min-width: 900px) and (min-height: 560px) and (prefers-reduced-motion: no-preference)", () => {
        const section = root.current!;
        section.classList.add("staged");
        const steps = gsap.utils.toArray<HTMLElement>(".beat", section);
        const shots = steps.map((step) => step.querySelector(".shot")!);
        const words = steps.map((step) => step.querySelector(".words")!);
        gsap.set(words.slice(1), { opacity: 0, y: 36 });
        gsap.set(shots.slice(1), { opacity: 0, y: 60, scale: 0.97 });
        const tl = gsap.timeline({
          defaults: { ease: "power2.inOut", duration: 0.4 },
          scrollTrigger: { trigger: section, start: "top top", end: "bottom bottom", scrub: 0.4 },
        });
        for (let i = 1; i < steps.length; i++) {
          const at = i - 0.25;
          tl.to(words[i - 1], { opacity: 0, y: -36, duration: 0.2, ease: "power2.in" }, at)
            .to(words[i], { opacity: 1, y: 0, duration: 0.25, ease: "power2.out" }, at + 0.22)
            .to(shots[i], { opacity: 1, y: 0, scale: 1 }, at);
        }
        // The light goes with each step, while the words are away.
        tl.to(section, { "--sky": "#cbb8f5" }, 1.75)
          .to(section, { "--sky": "#43307a", "--on-sky": "#efeafc" }, 2.75)
          .to(section, { "--sky": "#1a1230" }, 3.75)
          .to({}, { duration: 0.5 }, 4.3);
        return () => section.classList.remove("staged");
      });
    },
    { scope: root },
  );
  return (
    <section className="evening" id="how" ref={root} aria-labelledby="evening-title">
      <h2 id="evening-title" className="sr">One evening with Hearthost</h2>
      <ol>
        {EVENING.map((beat) => (
          <li className="beat" key={beat.time}>
            <div className="words">
              <time>{beat.time}</time>
              <h3>{beat.title}</h3>
              <p>{beat.text}</p>
            </div>
            <img className="shot" src={beat.large} srcSet={`${beat.small} 900w, ${beat.large} 1600w`} sizes="(min-width: 900px) 60vw, 94vw" width={1600} height={1000} alt={beat.alt} loading="lazy" />
          </li>
        ))}
      </ol>
    </section>
  );
}

function World() {
  const root = useRef<HTMLElement>(null);
  const [view, setView] = useState<"map" | "3d">("map");
  useGSAP(
    () => {
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.fromTo(".land", { yPercent: -14 }, { yPercent: 0, ease: "none", scrollTrigger: { trigger: root.current, start: "top bottom", end: "bottom top", scrub: true } });
      });
    },
    { scope: root },
  );
  return (
    <section className="world" ref={root} aria-labelledby="world-title">
      <div className={`sight ${view}`}>
        <img className="land" src={worldMap} width={1528} height={1120} alt="A Minecraft world seen from above, drawn by Hearthost" loading="lazy" hidden={view !== "map"} />
        <img className="hill" src={world3d} width={1400} height={568} alt="A piece of the same world in 3D" loading="lazy" hidden={view !== "3d"} />
      </div>
      <div className="world-say">
        <h2 id="world-title">See what everyone built</h2>
        <p>Hearthost draws a map of your Minecraft world straight from its files. Drag it around, or tip it into 3D.</p>
        <div className="switch" role="group" aria-label="View of the world">
          <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>From above</button>
          <button type="button" aria-pressed={view === "3d"} onClick={() => setView("3d")}>In 3D</button>
        </div>
      </div>
    </section>
  );
}

function Games() {
  const [id, setId] = useState(GAMES[0].id);
  const game = GAMES.find((g) => g.id === id)!;
  useEffect(() => {
    const asked = new URLSearchParams(location.search).get("game");
    if (GAMES.some((g) => g.id === asked)) setId(asked!);
  }, []);
  const pick = (next: string) => {
    setId(next);
    const url = new URL(location.href);
    url.searchParams.set("game", next);
    try {
      history.replaceState(null, "", url);
    } catch {
      // Opened as a file, where the address cannot be changed.
    }
  };
  return (
    <section className="games" id="games" aria-labelledby="games-title">
      <header>
        <h2 id="games-title">What will your friends type&nbsp;in?</h2>
        <p>That depends on the game. Pick one and see the note you’d send them.</p>
      </header>
      <div className="games-row">
        <fieldset>
          <legend className="sr">Game</legend>
          {GAMES.map((g) => (
            <label key={g.id} className={g.tried ? undefined : "new"}>
              <input type="radio" name="game" value={g.id} checked={g.id === id} onChange={() => pick(g.id)} />
              <span translate="no">{g.name}</span>
            </label>
          ))}
        </fieldset>
        <SpotlightCard className="note" theme="light" spotlightColor="#7c35f0" intensity={0.5} aria-live="polite">
          <h3 translate="no">{game.name}</h3>
          <dl>
            {game.send.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd translate="no">{value}</dd>
              </div>
            ))}
          </dl>
          <p>{game.how}</p>
          <footer>
            <span>Server download: {game.download.replace(" ", "\u00a0")}</span>
            {!game.tried && <strong>New: we haven’t seen this server working yet</strong>}
          </footer>
        </SpotlightCard>
      </div>
      <p className="fine">The names with a dotted line are new and not proven yet. We started the servers of all the others ourselves, though not every one has been joined with the real game.</p>
    </section>
  );
}

const ANSWERS: [string, React.ReactNode][] = [
  ["Is it really free?", "Yes. The server runs on your own PC, so there is nothing to rent. The program is open source under the MIT licence."],
  ["Does my PC have to stay on?", "While your friends play, yes. You can close the window, and Hearthost stays next to the clock. For a server that runs day and night, install Hearthost on a Linux machine."],
  ["Can friends join from their phones?", "In Minecraft, yes: choose phones, or phones and computers together. This is new. The servers run, but we haven’t joined from a real phone yet. Consoles usually don’t let you type in an address."],
  ["Why does Windows warn me?", <>The installer isn’t signed yet, because a signature costs money. Choose <b>More info</b>, then <b>Run anyway</b>. The whole source code is <a href={REPO}>on GitHub</a>.</>],
  ["How strong does my PC have to be?", "Minecraft needs about 2 GB of free memory and Terraria far less. Palworld, Rust and ARK want much more, and Hearthost warns you before you start if there isn’t enough."],
];

export function App() {
  useEffect(() => {
    if (window.matchMedia(CALM).matches) return;
    const lenis = new Lenis({ anchors: true });
    const tick = (time: number) => lenis.raf(time * 1000);
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <a href="#main" className="brand" translate="no"><Cube /> Hearthost</a>
        <nav aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#games">Games</a>
          <a href="#answers">Questions</a>
          <a href={REPO}>GitHub</a>
        </nav>
      </header>
      <main id="main">
        <Hero />
        <Evening />
        <World />
        <Games />
        <section className="answers" id="answers" aria-labelledby="answers-title">
          <h2 id="answers-title">Before you download</h2>
          <div>
            {ANSWERS.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="last" aria-labelledby="last-title">
          <h2 id="last-title">So, who’s hosting tomorrow?</h2>
          <a className="button on-purple" href={DOWNLOAD}>Download for Windows</a>
          <p><a href={`${REPO}/blob/main/docs/getting-started.md`}>Read the step-by-step guide</a> or <a href={`${REPO}/blob/main/docs/advanced.md`}>set it up on Linux</a></p>
        </section>
      </main>
      <footer className="end">
        <span className="brand" translate="no"><Cube size={20} /> Hearthost</span>
        <p>A fan-made tool. Not affiliated with, or endorsed by, Mojang, Microsoft or the makers of the other games. Addresses and passwords on this page are made up.</p>
      </footer>
    </>
  );
}
