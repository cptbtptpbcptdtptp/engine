import {
  Camera,
  CameraClearFlags,
  Material,
  RenderTarget,
  Shader,
  Sprite,
  SpriteMask,
  SpriteMaskInteraction,
  SpriteRenderer,
  Texture2D,
  TextureFormat,
  WebGLEngine
} from "@galacean/engine";
import { ShaderCompiler } from "@galacean/engine-shader-compiler";
import { expect, it } from "vitest";

function material(engine: WebGLEngine, name: string, stencil: string): Material {
  return new Material(
    engine,
    Shader.create(`Shader "Test/SpriteStencil/${name}" {
    SubShader "Default" { Pass "Main" {
      Tags { pipelineStage = "Forward" }
      RenderQueueType = Transparent;
      DepthState = { WriteEnabled = false; }
      RasterState = { CullMode = CullMode.Off; }
      ${stencil}
      VertexShader = vert; FragmentShader = frag;
      struct Attributes { vec3 POSITION; vec4 COLOR_0; };
      struct Varyings { vec4 tint; };
      mat4 renderer_MVPMat;
      Varyings vert(Attributes a) {
        Varyings v; gl_Position = renderer_MVPMat * vec4(a.POSITION, 1.0); v.tint = a.COLOR_0; return v;
      }
      void frag(Varyings v) { gl_FragColor = v.tint; }
    }}
  }`)
  );
}

it.each([1, 4])(
  "uses a free stencil bit for Inside and Outside while preserving material bits at %i×",
  async (samples) => {
    const engine = await WebGLEngine.create({
      canvas: document.createElement("canvas"),
      shaderCompiler: new ShaderCompiler()
    });
    try {
      const size = 32;
      engine.canvas.setResolution(size, size);
      const scene = engine.sceneManager.activeScene;
      scene.background.solidColor.set(0, 0, 0, 1);
      const root = scene.createRootEntity();
      const camera = root.createChild().addComponent(Camera);
      camera.entity.transform.setPosition(0, 0, 10);
      camera.isOrthographic = true;
      camera.orthographicSize = 1;
      const color = new Texture2D(engine, size, size, TextureFormat.R8G8B8A8_UNorm, false, false);
      camera.renderTarget = new RenderTarget(engine, size, size, color, TextureFormat.Depth24Stencil8, samples);
      const texture = new Texture2D(engine, 1, 1);
      texture.setPixelBuffer(new Uint8Array([255, 255, 255, 255]));
      const sprite = new Sprite(engine, texture);
      const mask = root.createChild().addComponent(SpriteMask);
      mask.sprite = sprite;
      mask.width = mask.height = 1;
      mask.entity.transform.setRotation(0, 0, 27);
      const receiver = root.createChild().addComponent(SpriteRenderer);
      const writer = root.createChild().addComponent(SpriteRenderer);
      const reader = root.createChild().addComponent(SpriteRenderer);
      for (const renderer of [receiver, writer, reader]) {
        renderer.sprite = sprite;
        renderer.width = renderer.height = 2;
      }
      receiver.color.set(1, 0, 0, 1);
      writer.priority = -1;
      writer.color.set(0, 0, 0, 1);
      reader.priority = 1;
      reader.color.set(0, 1, 0, 1);
      const render = () => {
        engine.update();
        const rgba = new Uint8Array(size * size * 4);
        color.getPixelBuffer(rgba);
        return rgba;
      };
      writer.enabled = reader.enabled = false;
      const reference = new Map<SpriteMaskInteraction, Uint8Array>();
      for (const mode of [SpriteMaskInteraction.VisibleInsideMask, SpriteMaskInteraction.VisibleOutsideMask]) {
        receiver.maskInteraction = mode;
        reference.set(mode, render());
      }
      const center = (size * (size / 2) + size / 2) * 4;
      expect(reference.get(SpriteMaskInteraction.VisibleInsideMask)![center]).toBe(255);
      expect(reference.get(SpriteMaskInteraction.VisibleOutsideMask)![center]).toBe(0);
      for (const [bit, writeMask] of [
        [0x01, 0x01],
        [0x80, 0x80],
        [0x01, 0xff],
        [0x80, 0xff]
      ]) {
        writer.setMaterial(
          material(
            engine,
            `Write${bit}_${writeMask}`,
            `StencilState = { Enabled = true; ReferenceValue = ${bit}; WriteMask = ${writeMask};
        PassOperationFront = StencilOperation.Replace; PassOperationBack = StencilOperation.Replace; }`
          )
        );
        reader.setMaterial(
          material(
            engine,
            `Read${bit}_${writeMask}`,
            `StencilState = { Enabled = true; ReferenceValue = ${bit}; Mask = 255; WriteMask = 0;
        CompareFunctionFront = CompareFunction.Equal; CompareFunctionBack = CompareFunction.Equal; }`
          )
        );
        camera.clearFlags = CameraClearFlags.All;
        writer.enabled = receiver.enabled = true;
        reader.enabled = false;
        for (const [mode, expected] of reference) {
          receiver.maskInteraction = mode;
          expect(render()).toEqual(expected);
        }
        // An ordinary stencil reader observes the exact application byte, both before and after view teardown.
        reader.enabled = true;
        const allGreen = render();
        expect(allGreen.every((value, i) => i % 4 !== 1 || value === 255)).toBe(true);
        reader.enabled = false;
        render();
        camera.clearFlags = CameraClearFlags.ColorDepth;
        writer.enabled = receiver.enabled = false;
        reader.enabled = true;
        expect(render()).toEqual(allGreen);
      }
    } finally {
      engine.destroy();
    }
  }
);
