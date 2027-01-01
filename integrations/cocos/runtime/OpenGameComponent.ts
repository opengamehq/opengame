import { _decorator, Component } from 'cc';
import { OpenGameServices } from './OpenGameServices';
import type { ServiceState } from './OpenGameServices';
const { ccclass, disallowMultiple } = _decorator;

/** Attach to the scene's bootstrap node. Destroying it removes its platform listeners. */
@ccclass('OpenGameComponent')
@disallowMultiple
export class OpenGameComponent extends Component {
  readonly services = new OpenGameServices();
  private off: (() => void) | null = null;
  private destroyed = false;
  onLoad(): void {
    this.off = this.services.observe((state: ServiceState) => this.node.emit('opengame-state', state));
    void this.services.init().then(result => {
      if (this.destroyed) return;
      this.node.emit('opengame-initialized', result);
    });
  }
  /** Call after a playable frame has rendered. onLoad/start may precede that frame. */
  reportPlayable(): void {
    this.node.emit('opengame-ready', this.services.ready());
  }
  update(): void { this.services.refreshEnvironment(); }
  onDestroy(): void {
    this.destroyed = true;
    this.off?.();
    this.off = null;
    this.services.dispose();
  }
}
