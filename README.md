# Whiff

Flies that learn smells with a real fruit fly's wiring, right in your browser.

[Open the live app](https://whiff-theta.vercel.app) or go straight to [how learning works](https://whiff-theta.vercel.app/#learn).

![Three flies in a small 3D room with food dishes, next to the live brain panel](docs/whiff.png)

So I read [FlyGM](https://arxiv.org/abs/2602.17997), a 2026 paper where the wiring of a whole fly brain becomes the controller for a simulated fly body, and I wanted to play with that data myself. Reproducing the paper needs MuJoCo, PPO and serious compute, and I wanted something you can open on a phone and poke at. So I asked a smaller question. I took the part of the brain that learns smells (it's called the mushroom body) and let it do its real job.

You get up to 12 flies in a room with food dishes. They can smell the food but they never see it. Teach one that smell A means sugar, let it go, and it heads for A. Nothing about how they move is scripted.

There's no server and no account. Everything runs on your device.

## try it

```sh
npm ci
npm run dev
```

`npm test` runs the tests, and `npm run build` typechecks and writes `dist/`.

1. Tap a fly, keep scent A, and click **Teach**. That's 20 smell-then-dopamine pairings, and they change synapses in that one fly.
2. Let it loose and watch where it goes.
3. Hit **Swap A ⇄ B tastes** and teach it again. The memory flips.
4. Remove the floor dish with A. The only sweet A left is on top of a block they can't climb, so they fly up for it.

## what's real and what I made up

| Part | Status |
|---|---|
| Smell-learning circuit | **Real wiring.** The right-hemisphere mushroom body from FlyWire v783 with its real synapse counts: 53 receptor types (1,134 receptor neurons), 139 projection neurons, 2,597 Kenyon cells, 1 APL neuron and 48 output neurons |
| Neurons and learning | **Simplified.** Firing rates, no spikes. Better than expected fires one dopamine cluster (PAM), worse than expected fires the other (PPL1), and each one weakens the synapses that were just active |
| Smells | A, B and C are **made up**, each on real receptor channels. The smell a fly leaves behind (cVA) uses its real channel, DA1 |
| Movement | **Artificial.** A small network with 20 senses in and 5 moves out, trained offline with Augmented Random Search. The reward is food eaten minus energy spent, plus a little for ending up closer to the smell of food. It's effectively linear and it isn't biology |
| Who follows or fights whom | **Counted** from what happens in the room |
| Whole brain (optional) | **Real wiring, simple neurons.** 138,639 neurons and the 2,700,513 connections with at least 5 synapses, as the spiking model from Shiu et al. 2024, in a Web Worker. It can drive one fly's feeding and escape |

The brain gets receptor activity and the movement network gets senses like touch, height and hunger. Neither one ever gets coordinates, colours or which dish pays.

## what I measured

| Check | Result |
|---|---|
| Taught A sweet and B bitter, 20 times | A reads +0.91 and B reads -0.33. C was never taught, but it shares 3 of A's 6 receptor types, so it reads +0.44 |
| Movement network in rooms it never trained on | 1.25 bites per fly in 40 seconds. A blank network gets 0.17 and a random one gets 0.22 |
| Whole brain, sugar at 200 Hz | The feeding neuron (MN9) fires at about 110 Hz, and at about 6 Hz once bitter is added |
| Whole brain, looming cells of the left eye at 100 Hz | The escape neuron (giant fibre) fires at about 92 Hz on the left and 70 Hz on the right |

The browser version of the whole brain is checked spike for spike against a dense version of the same model, and against rates from a slow numpy one in `scripts/brain-ref.py`. The whole-brain numbers above are the averages from that one, over 4 runs, saved in `public/brain/brain-783-ref.json`.

## what didn't work

They can lunge at each other and knock a feeder off its dish, but none of them learned that it pays. I got 0 lunges in the held-out worlds, and a second training run with scarce food also gave 0, so I didn't ship that one.

I tried mouldy food on its real channel (DA2) and dropped it. The circuit can't tell A from A with mould, the two look 0.99 similar to it. Real flies use a different, hard-wired pathway for that and I didn't wire it.

Smell fed into the whole brain runs away, with around 8,000 neurons firing about 600,000 spikes a second. So smell and learning stay on the mushroom body.

A few more limits. The mushroom body has no spikes, and the whole-brain model has spikes but no learning. There's no nerve cord and no courtship, and the vision is very crude.

## the learning page

The other half of the app is for people who've never seen a neuron. It's one 4×4 grid of lights, taught three ways:

| Teacher | What it's told |
|---|---|
| Tell it the answer | The right answer, every time. You turn the knobs yourself or let it auto-tune |
| Let it figure it out | Nothing at all. It finds 3 hidden shapes on its own, and sometimes gets stuck |
| Thumbs up, thumbs down | Only "good" or "bad", after it has guessed |

The third one is how the fly learns. Food is its thumbs up.

## where things are

| Path | What's in it |
|---|---|
| `src/simulation/engine.ts` | The room: food, smells, physics. It decides nothing for the flies |
| `src/simulation/mushroom-body.ts` | The real circuit and the dopamine rule |
| `src/simulation/policy.ts` | The movement network |
| `src/simulation/whole-brain.ts` | The spiking whole brain |
| `src/learning/` | The learning page |
| `src/world.ts`, `src/inspector.ts` | The 3D room and the live circuit |
| `scripts/` | Python that extracts the wiring from the public files, and TypeScript that trains the movement network |

To rebuild the wiring you need the public files named at the top of `scripts/extract-mb.py` and `scripts/extract-brain.py`. They're big, so they aren't in this repo.

## credits and licence

The code is [MIT](LICENSE). The wiring isn't mine. It comes from the FlyWire connectome (Dorkenwald et al. 2024, Schlegel et al. 2024) through the connectivity file of Shiu et al. 2024, and it stays under CC BY 4.0. If you use it, please cite them. The exact files, papers and changes are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The knob board goes back to Rosenblatt's Mark I Perceptron (1958), and the hand-built machine in [this video](https://www.youtube.com/watch?v=l-9ALe3U-Fg) inspired it.
