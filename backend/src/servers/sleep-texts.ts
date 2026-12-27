/**
 * What friends read in their own game about a server that is asleep, in the
 * language of whoever turned sleeping on.
 */
interface SleepText {
  asleep: string;
  waking: string;
  refused: string;
}

const TEXTS: Record<string, SleepText> = {
  en: {
    asleep: "Asleep. Join to wake it up.",
    waking: "The server was asleep and is starting now. Try again in a minute or two.",
    refused: "You are not on this server's list.",
  },
  hu: {
    asleep: "Alszik. Lépj be, és felébred.",
    waking: "A szerver aludt, most indul. Próbáld újra egy-két perc múlva.",
    refused: "Nem vagy rajta a szerver listáján.",
  },
  de: {
    asleep: "Schläft. Tritt bei, um ihn zu wecken.",
    waking: "Der Server hat geschlafen und startet jetzt. Versuch es in ein bis zwei Minuten noch einmal.",
    refused: "Du stehst nicht auf der Liste dieses Servers.",
  },
  es: {
    asleep: "Dormido. Entra para despertarlo.",
    waking: "El servidor estaba dormido y está arrancando. Vuelve a intentarlo en uno o dos minutos.",
    refused: "No estás en la lista de este servidor.",
  },
  fr: {
    asleep: "En veille. Rejoins-le pour le réveiller.",
    waking: "Le serveur était en veille et démarre. Réessaie dans une minute ou deux.",
    refused: "Tu n’es pas sur la liste de ce serveur.",
  },
  pl: {
    asleep: "Śpi. Dołącz, aby go obudzić.",
    waking: "Serwer spał i właśnie się uruchamia. Spróbuj ponownie za minutę lub dwie.",
    refused: "Nie ma cię na liście tego serwera.",
  },
  "pt-BR": {
    asleep: "Dormindo. Entre para acordá-lo.",
    waking: "O servidor estava dormindo e está iniciando. Tente de novo em um ou dois minutos.",
    refused: "Você não está na lista deste servidor.",
  },
  ru: {
    asleep: "Спит. Зайдите, чтобы разбудить.",
    waking: "Сервер спал и сейчас запускается. Попробуйте ещё раз через минуту-две.",
    refused: "Вас нет в списке этого сервера.",
  },
  "zh-CN": {
    asleep: "休眠中。加入即可唤醒。",
    waking: "服务器刚才在休眠，现在正在启动。请过一两分钟再试。",
    refused: "你不在此服务器的名单上。",
  },
};

export const knownLocale = (locale: unknown): string =>
  typeof locale === "string" && Object.hasOwn(TEXTS, locale) ? locale : "en";
export const sleepText = (locale: string | undefined): SleepText => TEXTS[knownLocale(locale)];
