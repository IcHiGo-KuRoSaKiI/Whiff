# Third-party notices

The code in this repository is MIT (see `LICENSE`). The files below contain data made by other people and keep their own terms.

## Fruit fly wiring

These files are derived from the FlyWire whole-brain connectome, version 783:

- `src/simulation/mb-wiring.json`
- `public/brain/brain-783.bin`, `brain-783.bin.gz`, `brain-783-pos.bin` and `brain-783.json`

They are shared under the [Creative Commons Attribution 4.0 licence](https://creativecommons.org/licenses/by/4.0/). Please credit:

- Dorkenwald, S. et al. Neuronal wiring diagram of an adult brain. *Nature* (2024). https://doi.org/10.1038/s41586-024-07558-y
- Schlegel, P. et al. Whole-brain annotation and multi-connectome cell typing of *Drosophila*. *Nature* (2024). https://doi.org/10.1038/s41586-024-07686-5
- Matsliah, A. et al. Neuronal parts list and wiring diagram for a visual system. *Nature* (2024). https://doi.org/10.1038/s41586-024-07981-1
- Berg, S. et al. Sexual dimorphism in the complete *Drosophila* male central nervous system connectome. *Cell* (2026). https://doi.org/10.1016/j.cell.2026.08.015
- FlyWire Consortium. FlyWire Whole-brain Connectome Connectivity Data (2024). https://doi.org/10.5281/zenodo.10676866

Where the inputs came from:

- Connectivity: `Connectivity_783.parquet` and `Completeness_783.csv` from [philshiu/Drosophila_brain_model](https://github.com/philshiu/Drosophila_brain_model), MIT, notice below.
- Neuron names, classes and positions: `Supplemental_file1_neuron_annotations.tsv` from [flyconnectome/flywire_annotations](https://github.com/flyconnectome/flywire_annotations). Version 3.0 or 3.1 of the file was used, and the four papers above are the ones its authors ask to have cited for it. That repository has no licence file. The annotations were first published with Schlegel et al. 2024, which is CC BY 4.0.

What was changed: the mushroom body file keeps only the right-hemisphere smell-learning circuit. The whole-brain files keep only connections with at least 5 synapses, and the numbers are packed for the browser. `scripts/extract-mb.py` and `scripts/extract-brain.py` show every step.

## Whole-brain spiking model

`src/simulation/whole-brain.ts` and `scripts/brain-ref.py` follow the equations and constants of the model in [philshiu/Drosophila_brain_model](https://github.com/philshiu/Drosophila_brain_model), described in:

- Shiu, P. K. et al. A *Drosophila* computational brain model reveals sensorimotor processing. *Nature* (2024). https://doi.org/10.1038/s41586-024-07763-9

```
MIT License

Copyright (c) 2023 Philip Shiu and Nico Spiller

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Libraries and fonts

Installed through npm, not copied into this repository: [three.js](https://github.com/mrdoob/three.js) (MIT), [Lucide](https://github.com/lucide-icons/lucide) icons (ISC), and the fonts DM Sans and Manrope through Fontsource (SIL Open Font License 1.1).
