import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ThinkingCornerProvider, useCorner } from "../../src/ThinkingCorner.jsx";
import "./style.css";

const cities = ["Cleveland", "New York", "Tokyo", "London"];
const tools = ["getTime", "getWeather"];

// The code is part of the returned observation, independent of the model's wording.
const conditions = {
  0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Rime fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Dense drizzle", 56: "Freezing drizzle", 57: "Dense freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Heavy freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Light showers",
  81: "Showers", 82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
  95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with heavy hail",
};

async function* events(response) {
  if (!response.body) throw new Error("The agent returned no data.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      const lines = (pending + (value ?? "")).split("\n");
      pending = done ? "" : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let event;
        try { event = JSON.parse(line); }
        catch { throw new Error("The agent returned an unreadable response."); }
        if (event.type === "error") throw new Error(event.message || "The agent could not finish.");
        if (!response.ok) throw new Error(`Request failed (${response.status}).`);
        yield event;
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function Icon({ name }) {
  const shapes = {
    pin: <><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.6"/></>,
    down: <path d="m6 9 6 6 6-6"/>,
    play: <path d="M6 4v16l13-8Z" fill="currentColor"/>,
    cancel: <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>,
    source: <path d="M6 18 18 6M6 6h12v12"/>,
    getTime: <><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,
    getWeather: <><path d="M7 20a5 5 0 1 1 1.4-9.8A6 6 0 0 1 20 12a4 4 0 1 1-1 8Z"/><path d="M4 7a4 4 0 0 1 7-3M3 2l1 1M1 6h1M8 1v1"/></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg>;
}

// A fixed illustration for each destination. Only the tool events supply readings.
function Skyline({ city }) {
  const landmarks = {
    Cleveland: <>
      <path d="M287 167V92h5V80h5V69h5V56h4V42h3V27h2v15h3v14h4v13h6v11h4v12h5v75Z"/>
      <path d="M363 167V63h5v-6h6v-6h6v-5h4V30h2v16h4v5h6v6h6v6h5v104Z"/>
      <path d="M424 167v-65h9V82h7V71h25v86Z"/>
      <path fill="url(#windows)" d="M293 94h34v63h-34zM369 66h32v86h-32zM442 76h19v77h-19z"/>
      <path d="M184 161v-18l36-25 43 43Z" fill="#f0e5ff"/><path d="M220 118v43h48Z" fill="#9684ed"/>
    </>,
    "New York": <>
      <path d="M286 167V82h5V66h6V47h4V34h3V16h2v18h3v13h4v19h6v16h5v85ZM427 168l9-116h11V23h2v29h11l7 116Z"/>
      <path d="M338 167V98h5V86h5V73h4l3-25 3 25h5v13h5v12h5v69Z"/>
      <path fill="url(#windows)" d="M293 83h24v76h-24zM343 102h24v57h-24zM439 56h17v101h-17z"/>
      <path d="M180 151q65 0 85-40 15 36 67 40m-67-53v65" fill="none" stroke="currentColor" strokeWidth="3"/>
    </>,
    Tokyo: <>
      <path d="M202 139 281 49l73 90Z" fill="#a493ee"/>
      <path d="m249 85 32-36 32 40-26-13-8 11-8-12Z" fill="#f8eaff"/>
      <path d="M379 167q33-55 33-127h6q0 72 33 127h-13q-23-51-23-49 0-2-23 49ZM401 76h28v8h-28ZM391 112h48v8h-48Z"/>
      <path d="M415 12v51m-13 48 24-25m-38 61 47-26m7 26-47-26" stroke="currentColor" strokeWidth="3"/>
      <path d="M465 164V66h3V48h3V34h3v14h4v18h3v98Z"/>
    </>,
    London: <>
      <g fill="none" stroke="currentColor"><circle cx="288" cy="111" r="51" strokeWidth="3"/>
        {Array.from({ length: 16 }, (_, i) => <path key={i} transform={`rotate(${i * 22.5} 288 111)`} d="M288 111V60M286 57h4"/>)}
        <path d="m265 166 23-55 23 55" strokeWidth="5"/></g>
      <path d="M353 165v-41h79v-20h16v20h23v41ZM375 154V68h-4l12-11 8-28 8 28 12 11h-4v86Z"/>
      <path d="M391 15v24" stroke="currentColor" strokeWidth="2"/>
      <circle cx="391" cy="83" r="11" fill="#fff1cb"/><path d="M379 103h24v52h-24zM355 128h113v26H355z" fill="url(#windows)"/>
      <path d="m463 156 29-97 9 97Z"/>
    </>,
  };
  return (
    <svg className="skyline" aria-hidden="true" viewBox="0 0 740 196" preserveAspectRatio="xMidYMax slice">
      <defs>
        <linearGradient id="sky" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#9885ee"/><stop offset=".66" stopColor="#e7d6ff"/><stop offset="1" stopColor="#ffe6c6"/>
        </linearGradient>
        <pattern id="windows" width="7" height="8" patternUnits="userSpaceOnUse">
          <path fill="#ffe7cc" opacity=".8" d="M1 1h2v3H1Z"/>
        </pattern>
        <pattern id="blocks" width="174" height="122" patternUnits="userSpaceOnUse" y="42">
          <path fill="currentColor" d="M0 122V79h18V56h20v26h16V43h5v-7h10v7h6v43h14V71h24v19h12V53h19v15h13v18h17v36Z"/>
          <path fill="url(#windows)" d="M21 60h14v62H21ZM57 48h14v74H57ZM92 78h17v44H92Zm36-19h12v63h-12Z"/>
        </pattern>
      </defs>
      <rect width="740" height="196" fill="url(#sky)"/>
      <circle cx="487" cy="91" r="53" fill="#fff1d9"/>
      <path fill="#fff" opacity=".43" d="M27 45h77v-6h28v6h26v3H27Zm126 14h53v4h-53ZM553 33h65v-5h31v5h40v3H553ZM459 62h76v4h-76Z"/>
      <g color="#8976d0" opacity=".68"><rect x="-32" y="43" width="820" height="121" fill="url(#blocks)" transform="translate(33 13)"/></g>
      <g fill="currentColor">{landmarks[city]}</g>
      <rect y="43" width="740" height="121" fill="url(#blocks)" opacity=".87"/>
      <path d="M0 156h740v40H0Z" fill="#423977"/>
      <path d="M0 162h740v34H0Z" fill="#8574d1"/>
      {Array.from({ length: 60 }, (_, i) => (
        <path key={i} stroke={i % 4 ? "#b9affb" : "#473e85"} opacity=".66" strokeWidth="2"
          d={`M${i * 199 % 740} ${165 + i * 17 % 31}h${9 + i * 13 % 36}`}/>
      ))}
      <path d="M438 165h97m-88 5h62m-37 5h50m-75 6h43m-18 7h34" stroke="#ffeacc" strokeWidth="2"/>
    </svg>
  );
}

function Reading({ name, tool }) {
  const reading = tool?.result;
  const isTime = name === "getTime";
  return (
    <div className="reading">
      <dt><Icon name={name}/><code>{name}()</code>{tool?.state === "running" && <span className="busy">Running</span>}</dt>
      {reading && (isTime ? (
        <dd><strong>{reading.localTime}</strong>{reading.timeZone}</dd>
      ) : (
        <dd>
          <strong>{reading.temperatureC} °C</strong>
          {conditions[reading.weatherCode] ?? `WMO ${reading.weatherCode}`} · Wind {reading.windKmh} km/h
        </dd>
      ))}
    </div>
  );
}

function Agent() {
  const [city, setCity] = useState(cities[0]);
  const [running, setRunning] = useState(false);
  const [readings, setReadings] = useState({});
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const active = useRef(null);
  const corner = useCorner();

  useEffect(() => () => active.current?.abort(), []);

  function reset(nextCity) {
    setCity(nextCity);
    setAnswer("");
    setError("");
    setReadings({});
  }

  async function run(place) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    reset(place);
    setRunning(true);
    const job = corner.start("Connecting…");
    const completed = new Set();
    try {
      const response = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ city: place }),
        signal: request.signal,
      });
      for await (const event of events(response)) {
        request.signal.throwIfAborted();
        if (event.type === "thinking") job.update("Thinking…");
        if (event.type === "tool" && tools.includes(event.name)) {
          const { name, state, result } = event;
          // The clock may finish in the same chunk as the next call.
          // Keep both completed tools visible while the model answers.
          if (state === "done") completed.add(name);
          job.update(state === "running" ? `Calling ${name}…` : `${[...completed].join(" + ")} done`);
          setReadings((prev) => ({ ...prev, [name]: { state, result } }));
        }
        if (event.type === "answer" && event.text?.trim()) {
          setAnswer(event.text);
          job.done(`${place} done.`);
          return;
        }
      }
      throw new Error("The connection closed before the agent answered.");
    } catch (err) {
      if (request.signal.aborted) {
        setReadings({});
        job.done(`${place} canceled.`);
      } else {
        setReadings((prev) => Object.fromEntries([...completed].map((name) => [name, prev[name]])));
        setError(err instanceof TypeError ? "Couldn’t reach the agent. Check your connection." : err.message);
        job.fail(`${place} failed.`, { label: "Retry", onClick: () => run(place) });
      }
    } finally {
      active.current = null;
      setRunning(false);
    }
  }

  return (
    <div className="page">
      <header>
        <div className="brand">
          <svg width="30" height="30" viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="#6b4ce6"/>
            <path d="M14 38h50v12q0 14-14 14H14Z" fill="#0b0b0c"/>
            <path d="m22 45 6 6-6 6" stroke="white" strokeWidth="3.6" strokeLinecap="round" fill="none"/>
            <rect x="33" y="49" width="20" height="4" rx="2" fill="white" opacity=".55"/>
          </svg>
          thinking_corner
        </div>
        <a href="https://github.com/johnnywon/thinking_corner/tree/main/examples/live-agent">Source <Icon name="source"/></a>
      </header>
      <main>
        <h1>Weather and time</h1>
        <div className="station">
          <Skyline city={city}/>
          <div className="toolbar">
            <label>
              <Icon name="pin"/>
              <select aria-label="City" disabled={running} value={city} onChange={(e) => reset(e.target.value)}>
                {cities.map((name) => <option key={name}>{name}</option>)}
              </select>
              <Icon name="down"/>
            </label>
            <button type="button" onClick={() => running ? active.current?.abort() : run(city)}>
              <Icon name={running ? "cancel" : "play"}/>
              {running ? "Cancel" : error ? "Retry" : answer ? "Run again" : "Run agent"}
            </button>
          </div>
          <div aria-live="polite" aria-atomic="true">
            {answer && <p className="answer">{answer}</p>}
            {error && <p className="answer error">{error}</p>}
          </div>
          <dl aria-label="Agent tools">
            {tools.map(name => <Reading key={name} name={name} tool={readings[name]}/>)}
          </dl>
        </div>
        {readings.getWeather?.result && <a className="credit" href="https://open-meteo.com/">Weather data by Open-Meteo <Icon name="source"/></a>}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <ThinkingCornerProvider showQueue timing={{ type: 13, exit: 80, hold: 40 }}>
    <Agent/>
  </ThinkingCornerProvider>,
);
