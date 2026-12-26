import { passTexture } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Vec4Node, WorldBuffers } from '../../engine/worlds/types';

/**
 * Le lastre della tavola: la composizione finisce qui (nero, colore, cremisi) e solo dopo si stampa sulla carta.
 * Sono due: girando pagina su una resta ferma quella di prima e sull'altra vive quella nuova.
 */
export class Plates extends THREE.Node<'vec4'> {
  /** La pagina che sta sotto, e il foglio che si gira o si strappa. A riposo conta solo la prima. */
  readonly base: THREE.TextureNode;
  readonly leaf: THREE.TextureNode;
  private readonly targets = [plate('a'), plate('b')] as const;
  private live: 0 | 1 = 0;
  private readonly material = new THREE.NodeMaterial();
  private readonly quad = new THREE.QuadMesh(this.material);
  private readonly size = new THREE.Vector2();
  private state: THREE.RendererUtils.RendererState | undefined;

  constructor(
    private readonly source: WorldBuffers['source'],
    private readonly layout: Vec4Node,
  ) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this.base = passTexture(this as never, this.targets[0].texture) as unknown as THREE.TextureNode;
    this.leaf = passTexture(this as never, this.targets[1].texture) as unknown as THREE.TextureNode;
  }

  /** La pagina di adesso si ferma e se ne comincia un'altra. `isLeafNew`: è la nuova a muoversi, come tornando indietro. */
  swap(isLeafNew: boolean): void {
    this.live = this.live === 0 ? 1 : 0;
    const now = this.targets[this.live].texture;
    const before = this.targets[this.live === 0 ? 1 : 0].texture;
    this.base.value = isLeafNew ? before : now;
    this.leaf.value = isLeafNew ? now : before;
  }

  /** Il foglio è girato: sotto resta la pagina viva. */
  settle(): void {
    this.base.value = this.targets[this.live].texture;
  }

  override updateBefore({ renderer }: THREE.NodeFrame): undefined {
    if (!renderer) return;
    renderer.getDrawingBufferSize(this.size);
    for (const target of this.targets) if (target.width !== this.size.x || target.height !== this.size.y) target.setSize(this.size.x, this.size.y);
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    renderer.setRenderTarget(this.targets[this.live]);
    this.quad.render(renderer);
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    this.material.fragmentNode = this.layout as unknown as THREE.Node;
    this.material.name = 'plus-ultra / lastre';
    // La scena va disegnata prima di questa passata: dichiararla come figlia fissa l'ordine.
    (builder as unknown as { getNodeProperties(node: THREE.Node): Record<string, THREE.Node> }).getNodeProperties(this).textureNode = this.source;
    return this.base as unknown as THREE.Node;
  }

  override dispose(): void {
    super.dispose();
    for (const target of this.targets) target.dispose();
    this.material.dispose();
  }
}

function plate(name: string): THREE.RenderTarget {
  const target = new THREE.RenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false });
  target.texture.name = `plus-ultra / lastra ${name}`;
  return target;
}
