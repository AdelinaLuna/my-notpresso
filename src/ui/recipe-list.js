// The saved recipes as cards, on Brew and in Saved. Styled in views/brew.css.
import { moveRecipe } from '../core/store.js';
import { effectiveRecipeTempMode, getRecipeTempKey, recipeDetailText } from '../core/drinks.js';
import { segments, check, tempOptions, setText } from './widgets.js';
import { bindReorder } from './reorder.js';
import { icon } from './icons.js';
import { h } from './dom.js';

const splitText = (coffee, water) => `Split: coffee ${coffee} / water ${water}`;

/**
 * The saved recipes as reorderable cards, shared by the Brew and Saved views. `side(recipe)` sits beside the name,
 * `actions(recipe)` follow Edit, and `detail` goes to recipeDetailText().
 */
export function recipeList(ctx, { itemClass, empty, detail, side, actions = () => [] }) {
  const { state } = ctx;
  const list = h('ul', { class: 'favorites' });
  let temps = []; // one updater per card, for temperature picks made here or in another view
  const syncTemps = () => temps.forEach((update) => update());

  function card(recipe, idx) {
    const desc = h('span', { class: 'fav-desc' });
    const options = [...tempOptions({ words: true })];
    if (recipe.splitTemp) options.push(['split', 'Split', 'Saved split temperature']);
    const group = segments(`${recipe.name} temperature`, options, (value) => {
      state.recipeTempOverrides[getRecipeTempKey(recipe, idx)] = value === 'split' ? 'split' : Number(value);
      ctx.emit('temps');
    });
    temps.push(() => {
      check(group, effectiveRecipeTempMode(state, recipe, idx));
      setText(desc, recipeDetailText(state, recipe, { splitText, ...detail, fallbackIdx: idx }));
    });
    return h('li', { class: `recipe-card ${itemClass}`, 'data-idx': idx },
      h('button', { type: 'button', class: 'drag-handle', 'aria-label': `Reorder ${recipe.name}: hold and drag, or use arrow keys` }, icon('drag')),
      h('div', { class: 'fav-info' },
        h('span', { class: 'fav-name' }, recipe.name),
        side(recipe),
        desc),
      h('div', { class: 'fav-actions' },
        group,
        h('m3e-button', { class: 'fav-brew', variant: 'filled', 'aria-label': `Brew ${recipe.name}`, onclick: () => ctx.brew.saved(idx) }, 'Brew'),
        h('m3e-icon-button', {
          class: 'fav-edit', 'aria-label': `Edit ${recipe.name} in Craft`,
          onclick: () => { ctx.emit('edit-recipe', { id: recipe.id }); ctx.showTab('craft'); }
        }, icon('craft')),
        ...actions(recipe)));
  }

  function render() {
    temps = [];
    if (!state.savedRecipes.length) {
      list.replaceChildren(h('li', { class: 'hint' }, empty));
      return;
    }
    list.replaceChildren(...state.savedRecipes.map(card));
    syncTemps();
  }

  bindReorder(list, {
    item: `.${itemClass}`,
    onCancel: render,
    onMove: (from, to) => {
      const moved = moveRecipe(state.savedRecipes, from, to);
      if (!moved) return render();
      ctx.saveRecipes();
      ctx.snackbar(`Moved "${moved.name}"`);
    }
  });
  ctx.on('recipes', render);
  ctx.on('temps', syncTemps);

  return { element: list, render };
}
