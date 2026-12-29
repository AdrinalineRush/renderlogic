(() => {
    // RL Guides 0.6.0 organic estimates, in percent of the relevant frame dimension.
    const presets = {
        reels: { top: 12, bottom: 30, left: 6, right: 17 },
        shorts: { top: 13, bottom: 25, left: 6, right: 17 }
    };
    const sides = Object.keys(presets.reels);
    presets.both = Object.fromEntries(sides.map(side => [side, Math.max(presets.reels[side], presets.shorts[side])]));

    const tool = document.querySelector('.safe-tool');
    const profile = tool.querySelector('select');
    const preview = tool.querySelector('.safe-preview span');
    const output = tool.querySelector('output');

    function render() {
        const margins = {};
        for (const side of sides) {
            const input = tool.querySelector('#safe-' + side);
            if (profile.value !== 'custom') input.value = presets[profile.value][side];
            const percent = input.valueAsNumber;
            const dimension = side === 'left' || side === 'right' ? 1080 : 1920;
            margins[side] = Math.ceil(dimension * percent / 100);
            preview.style[side] = percent + '%';
            input.labels[0].querySelector('span').textContent = percent + '%';
            input.setAttribute('aria-valuetext', percent + '%');
        }
        const width = 1080 - margins.left - margins.right;
        const height = 1920 - margins.top - margins.bottom;
        output.value = 'Safe area · ' + width + ' × ' + height + ' px';
    }

    tool.addEventListener('input', event => {
        if (event.target.type === 'range') profile.value = 'custom';
        render();
    });
    render();
    tool.hidden = false;
})();
