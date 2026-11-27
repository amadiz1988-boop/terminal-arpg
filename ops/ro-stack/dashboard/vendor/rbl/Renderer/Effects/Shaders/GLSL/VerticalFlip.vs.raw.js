export default "#version 300 es\nin vec2 aPosition;\nin vec2 aTextureCoord;\nout vec2 vTextureCoord;\nvoid main() {\n\tvTextureCoord = aTextureCoord;\n\tgl_Position = vec4(aPosition, 0.0, 1.0);\n}";
