import { Entity } from '../types/schema';

export interface Command {
  execute(): void;
  undo(): void;
  label: string;
}

export class AddEntityCommand implements Command {
  label = 'Add Entity';
  private entityId: string;
  private entityData: Entity;
  private store: any;

  constructor(entityId: string, entityData: Entity, store: any) {
    this.entityId = entityId;
    this.entityData = entityData;
    this.store = store;
  }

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
  private entityId: string;
  private store: any;

  constructor(entityId: string, store: any) {
    this.entityId = entityId;
    this.store = store;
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
  private entityId: string;
  private changes: Partial<Entity>;
  private store: any;

  constructor(entityId: string, changes: Partial<Entity>, store: any, previousData?: Partial<Entity>) {
    this.entityId = entityId;
    this.changes = changes;
    this.store = store;
    if (previousData) {
      this.previousData = previousData;
    } else {
      const existing = this.store.document.entities[entityId];
      this.previousData = existing ? { ...existing } : {};
    }
  }

  execute() {
    this.store.updateEntity(this.entityId, this.changes);
  }

  undo() {
    this.store.updateEntity(this.entityId, this.previousData);
  }
}

export class CompositeCommand implements Command {
  public label: string;
  private commands: Command[];

  constructor(label: string, commands: Command[]) {
    this.label = label;
    this.commands = commands;
  }

  execute() {
    this.commands.forEach(c => c.execute());
  }

  undo() {
    [...this.commands].reverse().forEach(c => c.undo());
  }
}
