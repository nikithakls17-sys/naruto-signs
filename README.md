# Naruto Hand Sign Jutsu Activator

Perform real Naruto hand signs in front of your webcam and watch jutsu come to life.

## What It Does

Uses your webcam and hand landmark detection to recognize Naruto hand signs in real time. When you hold the correct sign (or complete a sequence), the corresponding jutsu activates with a full-screen visual effect. No keyboard. No buttons. Just your hands.

## The 4 Jutsu

| Jutsu | Hand Signs | How to Trigger |
|---|---|---|
| **Shadow Clone Jutsu** | Clone | Hold the Clone sign for 1.5s |
| **Rasengan** | Rasengan | Hold the Rasengan sign for 1.5s |
| **Fireball Jutsu** | Horse → Tiger → Boar | Perform each sign in sequence, hold 1s each |
| **Chidori** | Ox → Hare → Monkey | Perform each sign in sequence, hold 1s each |

## Tech Stack

- **React + Vite** — UI and dev tooling
- **MediaPipe Hands** — real-time 3D hand landmark detection
- **MediaPipe Selfie Segmentation** — background separation for the jutsu overlay effects
- **KNN Classifier** — classifies hand poses into named signs based on landmark features

## Run Locally

```bash
npm install
npm run dev
```

Then open your browser, allow webcam access, and start throwing signs.
