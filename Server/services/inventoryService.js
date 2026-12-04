import { randomUUID } from 'node:crypto';
import * as inventoryRepository from '../repositories/inventoryRepository.js';

export function createInventoryService({
  database,
  repository = inventoryRepository,
  idFactory = randomUUID,
}) {
  return {
    list(userId) {
      return repository.listByUserId(database, userId);
    },

    async create(userId, input) {
      const connection = await database.getConnection();
      let transactionStarted = false;
      try {
        await connection.beginTransaction();
        transactionStarted = true;

        const ingredientId = await repository.resolveIngredient(connection, input.name);
        const id = idFactory();
        await repository.insertItem(connection, {
          id,
          userId,
          ingredientId,
          ...input,
        });
        const item = await repository.findById(connection, userId, id);
        if (!item) throw new Error('Created inventory item could not be loaded');

        await connection.commit();
        transactionStarted = false;
        return item;
      } catch (error) {
        if (transactionStarted) {
          try {
            await connection.rollback();
          } catch {
            // Preserve the original failure for the shared error handler.
          }
        }
        throw error;
      } finally {
        connection.release();
      }
    },

    update(userId, id, input) {
      return repository.patchById(database, userId, id, input);
    },

    remove(userId, id) {
      return repository.deleteById(database, userId, id);
    },
  };
}
