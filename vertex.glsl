#version 300 es
uniform mat4 u_mvpMatrix;
layout(location = 0) in vec3 a_Position;
layout(location = 1) in float a_offset;   // сдвиг по глубине (в единицах clip-пространства)
layout(location = 2) in float a_side;     // координата поперёк ленты: −1 левый край, +1 правый,
                                          // 0 – середина (и всё, что не лента)

// Модуль сдвига по глубине в оконных координатах [0, 1].
// Направление сдвига (к камере / от камеры) выбирается во фрагментном
// шейдере по gl_FrontFacing, которое в вершинном шейдере недоступно.
out highp float v_depthOffset;
out highp float v_side;

void main() {
  vec4 pos = u_mvpMatrix * vec4(a_Position, 1.0);
  gl_Position = pos;
  // z_win = 0.5 * z_clip / w + 0.5  =>  Δz_win = 0.5 * Δz_clip / w
  v_depthOffset = 0.5 * abs(a_offset) / pos.w;
  // Внутри треугольника v_side меняется линейно от −1 до +1:
  // |v_side| = 1 ровно на расстоянии полуширины ленты от её осевой линии
  v_side = a_side;
}
