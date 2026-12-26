[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Dashboard card

HAGHS brings its own dashboard card (since v2.6.1). There is nothing to install and nothing to copy: add it like any other card of Home Assistant.

<img width="816" height="398" alt="The HAGHS card as Today, Arc and Tile" src="https://raw.githubusercontent.com/HA-Pulse/home-assistant-global-health-score/main/docs/images/dashboard-card.png" />

## UI Integration

1. Open your dashboard, choose **Edit dashboard**, then **Add card**.
2. On the tab **By card** search for **HAGHS**. The card shows a preview with your own score. On the tab **By entity** pick the HAGHS score sensor instead: the card is among the suggestions, under **Community**.
3. Tap it, choose a display and save.

The card finds your HAGHS by itself, also when you renamed the sensor. HAGHS providing its data as sensor attributes stays as it is, see [Sensor attributes](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/attributes.md).

### Displays

| Display | What it shows |
|---|---|
| **Today** (default) | Score, status, one sentence, the two biggest causes with their points, one line for the rest and the button **Start check-up** |
| **Arc** | The score as a large arc with its status and one sentence |
| **Tile** | One line for the grid beside other tiles: score, how many things are open and the biggest cause, on half the width without the cause |

At 100 points the Today display gets small. With only small things open it lists them without the button. On a wide place the arc and the causes stand side by side. If HAGHS has no value, for example right after a restart of Home Assistant, the card says so and comes back by itself; with **Hide when all is well** it stays hidden until then.

### Settings

| Setting | Meaning |
|---|---|
| **Display** | Today, Arc or Tile |
| **Check-up button** | On the Today display, for administrators, shown when at least two things cost points and not only small things are open. On by default |
| **Hide when all is well** | The card only appears once something costs points. While you edit the dashboard it is always visible. Off by default |
| **Which HAGHS** | Only offered when you have several HAGHS entries; without a choice the card shows the first |

### Who sees what

Everybody who may see the score sensor can read the card. For administrators its rows lead into [the HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md): a cause opens that cause, the score opens Today and the button starts the check-up. Other users see the same score, causes and points without links and without the button, because the panel is for administrators only. The card reads and changes nothing.

### Cards copied before v2.6.1

Up to v2.6.0 the documentation offered a card as YAML to copy ("HAGHS Lite"). A copy in your dashboard keeps working, because the sensor attributes it reads are unchanged. It is no longer developed and no longer part of the documentation. A copy from v2.5 or older (Lite v1.4) shows some lines twice since v2.6.0. To switch, add the new card and delete the old one.

## The HAGHS panel

The HAGHS panel has its own page: [docs/panel.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
