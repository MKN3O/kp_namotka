#version 300 es
precision highp float;
uniform vec3 u_Color;
// ---- Освещение по модели Фонга ----
uniform float u_lighting;   // 1 – освещать, 0 – плоский цвет (линия нити)
uniform vec3  u_lightDir;   // направление НА источник, в мировых координатах
uniform vec3  u_eyePos;     // положение камеры в мире
uniform float u_specular;   // k_s – коэффициент зеркального отражения материала
uniform float u_shininess;  // n   – показатель блеска (чем больше, тем уже блик)

in float v_depthOffset;
in float v_side;
in vec3 v_worldPos;
in vec3 v_normal;
out vec4 fragColor;

const float EDGE_DARK  = 0.45;  // яркость у самой кромки (до чёрной линии), доля от u_Color
const float EDGE_PX    = 1.5;   // ширина чёрной кромки в пикселях

const float K_AMBIENT  = 0.25;  // k_a – фоновое освещение
const float K_DIFFUSE  = 0.75;  // k_d – диффузное отражение
const vec3  LIGHT_COLOR = vec3(1.0);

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

  // Модель Фонга: I = k_a·C + k_d·C·max(N·L, 0) + k_s·(R·V)^n,
  // R = reflect(−L, N) – отражённый луч, V – направление на камеру.
  // Считается для каждого фрагмента по интерполированной нормали.
  if (u_lighting > 0.5) {
    vec3 N = normalize(v_normal);
    // Двустороннее освещение: изнанка освещается со своей стороны
    if (!gl_FrontFacing) N = -N;
    vec3 L = normalize(u_lightDir);
    vec3 V = normalize(u_eyePos - v_worldPos);

    float diff = max(dot(N, L), 0.0);
    float spec = 0.0;
    if (diff > 0.0) {                 // блика нет на неосвещённой стороне
      vec3 R = reflect(-L, N);
      spec = pow(max(dot(R, V), 0.0), u_shininess);
    }
    color = color * (K_AMBIENT + K_DIFFUSE * diff) * LIGHT_COLOR
          + u_specular * spec * LIGHT_COLOR;
  }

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
