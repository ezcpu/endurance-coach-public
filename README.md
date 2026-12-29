# Endurance Coach

A self-hosted web app for runners, cyclists and other endurance athletes. It reads your activities, sleep, HRV, resting heart rate, stress and Body Battery from Garmin, works out your training load and daily readiness, builds a training plan around your goal (or only tracks, if you prefer) and lets you ask an AI coach, powered by Google Gemini, about your training. It can be installed on a phone like an app. It runs on Node.js with no npm dependencies.

How the load and readiness numbers are calculated is explained in [docs/training-methodology.md](docs/training-methodology.md).

## Run it

You need Node.js 20 or newer, a read-only Garmin Connect Personal API key and a Gemini API key.

```bash
cp .env.example .env   # then put your own keys in .env
npm start
```

Open http://localhost:3000. To run it with Docker instead, use `docker compose up -d --build` and open http://localhost:3080.

Run the tests with `npm test`.

This is a personal project and is not affiliated with Garmin or Google. Its output is not medical advice.

## License

[MIT](LICENSE). The bundled Instrument Sans font has its own license, in [public/fonts/OFL.txt](public/fonts/OFL.txt).
