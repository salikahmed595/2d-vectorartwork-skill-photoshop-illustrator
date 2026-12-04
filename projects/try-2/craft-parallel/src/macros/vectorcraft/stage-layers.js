// #script stage-layers
// The seven production stages as named layers, bottom to top, so every stage's work stays separate and editable.
// vc.args: {} (none)
var STAGE_LAYERS = ['Sketch', 'Line Art', 'Color Fill', 'Texture', 'Shadows & Highlights', 'Effects', 'Color Grading'];
(function main() {
  var ids = [];
  for (var i = 0; i < STAGE_LAYERS.length; i++) ids.push(vc.run('layer.new', { name: STAGE_LAYERS[i], top: true }).id);
  vc.log({ macro: 'stage-layers', layers: STAGE_LAYERS, ids: ids });
})();
