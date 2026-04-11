import { Entity } from '../types/schema';

export interface Command {
  execute(): void;
  undo(): void;
  label: string;
}

export class AddEntityCommand implements Command {
  label = 'Add Entity';
  constructor(
    private entityId: string,
    private entityData: Entity,
    private store: any
  ) {}

  execute() {
    this.store.addEntity(this.entityData);
  }

  undo() {
    this.store.removeEntity(this.entityId);
  }
}

export class RemoveEntityCommand implements Command {
  label = 'Remove Entity';
  private previousData: Entity | undefined;

  constructor(
    private entityId: string,
    private store: any
  ) {
    this.previousData = this.store.document.entities[entityId];
  }

  execute() {
    this.store.removeEntity(this.entityId);
  }

  undo() {
    if (this.previousData) {
      this.store.addEntity(this.previousData);
    }
  }
}

export class UpdateEntityCommand implements Command {
  label = 'Update Entity';
  private previousData: Partial<Entity>;

  constructor(
    private entityId: string,
    private changes: Partial<Entity>,
    private store: any
  ) {
    const existing = this.store.document.entities[entityId];
    this.previousData = existing ? { ...existing } : {};
  }

  execute() {
    this.store.updateEntity(this.entityId, this.changes);
  }

  undo() {
    this.store.updateEntity(this.entityId, this.previousData);
  }
}

export class CompositeCommand implements Command {
  constructor(
    public label: string,
    private commands: Command[]
  ) {}

  execute() {
    this.commands.forEach(c => c.execute());
  }

  undo() {
    [...this.commands].reverse().forEach(c => c.undo());
  }
}
