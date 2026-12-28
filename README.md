# Blotmeter

Meet de banden op een foto van een western blot. Je trekt een kader om een rij banden; het programma zoekt de lanen, trekt de achtergrond af en deelt door je laadcontrole of het totaal eiwit. Het waarschuwt als een band verzadigd is of buiten het evenredige bereik valt.

*English: measures band intensity on western blot images, with background subtraction, normalisation to a loading control or total protein, and warnings for saturated bands. Use the English button at the top right.*

<!-- screenshots:start -->
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png"><img src="docs/screenshots/overview.png" alt="Het voorbeeld in Blotmeter" width="1200"></picture>
<!-- screenshots:end -->

## Gebruiken

1. Download `Western-Blot-Measurer.html` bij [Releases](../../releases/latest).
2. Dubbelklik op het bestand. Het opent in je browser.
3. Sleep de originele TIFF van je imager in het venster. Staat je laadcontrole op een ander beeld, open dat dan ook.
4. Klik op *Rij banden aanwijzen* en trek een kader over alle lanen. Doe hetzelfde voor de laadcontrole.
5. Vul per laan een groep in en kies onder *Uitkomst* waardoor je deelt.

Installeren is niet nodig. Op het startscherm staat een verzonnen voorbeeld.

## Wat het kan

- TIFF openen met 8, 16 of 32 bit, ook met meer lagen, en PNG, JPEG, WebP en BMP
- Lichte banden op donker en donkere banden op licht
- Lanen zoeken, ook lege; elk kader is te verslepen en binnen een rij zijn alle kaders even groot
- Lanen overslaan, bijvoorbeeld een ladder
- Delen door een laadcontrole of door het totaal eiwit, op hetzelfde of een ander beeld van dezelfde blot
- Groepen vergelijken, met elke laan als punt in de grafiek
- Met een verdunningsreeks op de blot laten zien in welk bereik het signaal evenredig is met de lading
- Scans van film of een gekleurde gel omrekenen naar optische dichtheid
- Opslaan als CSV, als beeld met de kaders erop en als grafiek, plus een tekst voor je methode

## Hoe het meet

Het volume van een band is de som van alle pixelwaarden in het kader min de achtergrond. De achtergrond is een rechte lijn tussen de boven- en onderrand van het kader, elk 15% van de hoogte. Bij totaal eiwit zijn dat de linker- en rechterrand. Je kunt ook alleen de laagste rand gebruiken, of niets aftrekken.

| Waarschuwing | Betekenis |
| --- | --- |
| verzadigd | minstens drie pixels staan op de hoogste waarde, of er is een opeenhoping net onder een lager plafond |
| niet boven achtergrond | het volume is kleiner dan drie keer de ruis |
| loopt door in de rand | de band past niet in het kader, of er zit iets vlak naast |
| kaders overlappen | een deel van het signaal telt dubbel |
| buiten bereik reeks | het signaal ligt buiten het evenredige deel van je verdunningsreeks |

Een bereik heet evenredig als bij minstens drie opeenvolgende ladingen het signaal per µg hoogstens 20% van het gemiddelde afwijkt. Die 20% is een eigen keuze en geen norm.

## Waar je op moet letten

- Een western blot geeft verhoudingen, geen hoeveelheden. Vergelijk alleen lanen van dezelfde blot en dezelfde belichting.
- [Delen door een laadcontrole klopt alleen als beide signalen evenredig zijn met de hoeveelheid eiwit](https://doi.org/10.1155/2019/5214821).
- Verzadigde banden zijn niet te herstellen. Neem een kortere belichting.
- Lanen van hetzelfde monster zijn geen biologische herhalingen. Het programma toetst daarom geen verschillen.
- Zit er een vlek of een andere band dicht bij de rij, dan kan het aantal lanen verkeerd zijn. Vul het dan zelf in en kijk de kaders na.

## Waarop het is getest

- Verzonnen blots waarvan de hoeveelheden bekend zijn: de verhoudingen kloppen binnen 3%, ook bij een schuine achtergrond.
- Drie echte blots uit openbare repositories ([ETS1 en GAPDH](https://github.com/jam20051017/wb-gray-quant), [actine](https://github.com/csitron/Western-Blot-Quantification-in-MATLAB)), vergeleken met ImageJ 1.54p. De som zonder aftrek is gelijk. Met ImageJ's *rolling ball* (straal 50) wijken de verhoudingen tussen de banden hoogstens 2% af. Bij de GAPDH-blot, waarvan alle banden verzadigd zijn, loopt dat op tot 11%.
- Chromium. Firefox en Safari zijn niet getest, en ook geen echte `.gel`-bestanden (vierkantswortelschaal), filmscans of beelden van totaal eiwit.

Meer lezen: [Taylor e.a. 2013](https://doi.org/10.1007/s12033-013-9672-6) over betrouwbaar kwantificeren, [Butler e.a. 2019](https://doi.org/10.1155/2019/5214821) over veelgemaakte fouten en [Westerberg e.a. 2025](https://doi.org/10.1371/journal.pone.0328136) over totaal eiwit.

## Internet en updates

Je bestanden blijven op je eigen computer. Zodra je een bestand opent, blokkeert de browser elke verbinding. Het programma kijkt hoogstens één keer per dag bij GitHub of er een nieuwe versie is; uitzetten kan bij *Uitleg*. Met *Bijwerken* vervangt het zichzelf in Chrome en Edge. In andere browsers download je zo het nieuwe bestand.

## Voor ontwikkelaars

Geschreven in JavaScript, zodat het zonder installatie in de browser werkt. Er zijn geen dependencies. `calc.js` bevat het rekenwerk, `tiff.js` leest TIFF, `app.js` is de interface, `text.js` bevat de teksten en `example.js` tekent het voorbeeld. De bestanden die met `kit` beginnen komen uit [tool-starter](https://github.com/svgbml/tool-starter).

```
node --test         # tests
node build.js       # maakt dist/Western-Blot-Measurer.html
node look.js        # schermafbeeldingen in beide talen (heeft Playwright nodig)
node look-blot.js   # werkt het programma door in een echte browser (heeft Playwright nodig)
```

Nieuwe versie uitbrengen: verhoog `version` in `tool.js`, schrijf in `release-notes.md` wat er nieuw is en start bij *Actions* de workflow *Release*.
