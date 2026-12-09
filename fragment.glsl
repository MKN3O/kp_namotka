#version 300 es
precision highp float;
uniform vec3 u_Color;
in float v_depthOffset;
in float v_side;
out vec4 fragColor;

const float EDGE_DARK  = 0.45;  // яркость у самой кромки (до чёрной линии), доля от u_Color
const float EDGE_PX    = 1.5;   // ширина чёрной кромки в пикселях

void main() {
  // Расстояние от осевой линии ленты в долях полуширины: 0 – середина, 1 – край
  float s = abs(v_side);
  // Сколько единиц v_side приходится на один пиксель экрана. Считается до
  // любых ветвлений: производные определены только в однородном потоке.
  // max(…) – у оправки и каретки v_side постоянно, fwidth = 0, а smoothstep
  // с совпадающими порогами не определён.
  float px = max(fwidth(v_side), 1e-6);

  // Градиент: от полного цвета в середине к затемнённому у краёв
  vec3 color = u_Color * mix(1.0, EDGE_DARK, s * s);

  // Чёрная кромка: точки на расстоянии полуширины (s → 1). Ширина задаётся
  // в пикселях, поэтому кромка видна при любом удалении камеры;
  // smoothstep сглаживает её границу.
  float edge = smoothstep(1.0 - (EDGE_PX + 1.0) * px, 1.0 - EDGE_PX * px, s);
  color = mix(color, vec3(0.0), edge);

  fragColor = vec4(color, 1.0);
  float d = 0.0;
  if (gl_FrontFacing) {
    d = -v_depthOffset;
  } else {
    fragColor.rgb *= 0.5;
    d = v_depthOffset;
  }

  // Лицевые фрагменты приближаем к камере, нелицевые – отдаляем.
  // Кромка – часть тех же треугольников, поэтому сдвигается вместе с лентой.
  gl_FragDepth = clamp(gl_FragCoord.z + d, 0.0, 1.0);
}
