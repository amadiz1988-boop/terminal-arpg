export default "#version 300 es\nprecision highp float;\nin vec2 aPosition;\nout vec2 vUv;\n\nvoid main() {\n\tvUv = aPosition * 0.5 + 0.5;\n\tgl_Position = vec4(aPosition, 0.0, 1.0);\n}";
