/**
 * RoomManager - Manages users across multiple rooms
 * 
 * Key Concept: Tracks which users are in which rooms
 * Does NOT manage pipelines (that's done in index.js)
 * 
 * Architecture:
 * - rooms: Map<roomId, Set<userId>> - which users are in each room
 * - userRooms: Map<userId, Set<roomId>> - which rooms each user is in
 */
class RoomManager {
  constructor() {
    // Map: roomId -> Set of userIds in that room
    this.rooms = new Map();
    
    // Map: userId -> Set of roomIds that user is in
    this.userRooms = new Map();
  }

  /**
   * Add a user to a room
   * @param {string} roomId - Room identifier
   * @param {string} userId - User identifier (typically socket.id)
   */
  addUser(roomId, userId) {
    // Add to rooms map
    if (!this.rooms.has(roomId)) {
      this.rooms.set(roomId, new Set());
      console.log(`🆕 [ROOM] Created new room: ${roomId}`);
    }
    this.rooms.get(roomId).add(userId);

    // Add to userRooms map
    if (!this.userRooms.has(userId)) {
      this.userRooms.set(userId, new Set());
    }
    this.userRooms.get(userId).add(roomId);

    console.log(`➕ [ROOM] Added user ${userId} to room ${roomId}`);
    console.log(`   Room now has ${this.rooms.get(roomId).size} users`);
  }

  /**
   * Remove a user from a room
   * @param {string} roomId - Room identifier
   * @param {string} userId - User identifier
   */
  removeUser(roomId, userId) {
    // Remove from rooms map
    if (this.rooms.has(roomId)) {
      this.rooms.get(roomId).delete(userId);

      // Delete empty rooms
      if (this.rooms.get(roomId).size === 0) {
        this.rooms.delete(roomId);
        console.log(`🗑️  [ROOM] Deleted empty room: ${roomId}`);
      } else {
        console.log(`➖ [ROOM] Removed user ${userId} from room ${roomId}`);
        console.log(`   Room now has ${this.rooms.get(roomId).size} users`);
      }
    }

    // Remove from userRooms map
    if (this.userRooms.has(userId)) {
      this.userRooms.get(userId).delete(roomId);

      // Delete empty user entries
      if (this.userRooms.get(userId).size === 0) {
        this.userRooms.delete(userId);
      }
    }
  }

  /**
   * Get all users in a room
   * @param {string} roomId - Room identifier
   * @returns {Array<string>} Array of user IDs
   */
  getUsers(roomId) {
    if (!this.rooms.has(roomId)) {
      return [];
    }
    return Array.from(this.rooms.get(roomId));
  }

  /**
   * Get all rooms a user is in
   * @param {string} userId - User identifier
   * @returns {Array<string>} Array of room IDs
   */
  getUserRooms(userId) {
    if (!this.userRooms.has(userId)) {
      return [];
    }
    return Array.from(this.userRooms.get(userId));
  }

  /**
   * Get total number of rooms
   * @returns {number} Number of active rooms
   */
  getRoomCount() {
    return this.rooms.size;
  }

  /**
   * Get number of users in a specific room
   * @param {string} roomId - Room identifier
   * @returns {number} Number of users in the room
   */
  getUserCount(roomId) {
    if (!this.rooms.has(roomId)) {
      return 0;
    }
    return this.rooms.get(roomId).size;
  }

  /**
   * Get all room IDs
   * @returns {Array<string>} Array of all room IDs
   */
  getAllRooms() {
    return Array.from(this.rooms.keys());
  }

  /**
   * Check if a user is in a specific room
   * @param {string} roomId - Room identifier
   * @param {string} userId - User identifier
   * @returns {boolean} True if user is in room
   */
  isUserInRoom(roomId, userId) {
    return this.rooms.has(roomId) && this.rooms.get(roomId).has(userId);
  }

  /**
   * Get all users across all rooms (total unique users)
   * @returns {Array<string>} Array of all user IDs
   */
  getAllUsers() {
    return Array.from(this.userRooms.keys());
  }

  /**
   * Get total number of unique users across all rooms
   * @returns {number} Number of unique users
   */
  getTotalUserCount() {
    return this.userRooms.size;
  }

  /**
   * Get detailed room information
   * @param {string} roomId - Room identifier
   * @returns {Object|null} Room details or null if room doesn't exist
   */
  getRoomInfo(roomId) {
    if (!this.rooms.has(roomId)) {
      return null;
    }

    const users = this.getUsers(roomId);
    return {
      roomId: roomId,
      userCount: users.length,
      users: users,
      createdAt: null, // Could add timestamp tracking if needed
    };
  }

  /**
   * Get detailed user information
   * @param {string} userId - User identifier
   * @returns {Object|null} User details or null if user doesn't exist
   */
  getUserInfo(userId) {
    if (!this.userRooms.has(userId)) {
      return null;
    }

    const rooms = this.getUserRooms(userId);
    return {
      userId: userId,
      roomCount: rooms.length,
      rooms: rooms,
    };
  }

  /**
   * Get statistics about all rooms
   * @returns {Object} Room statistics
   */
  getStatistics() {
    const stats = {
      totalRooms: this.getRoomCount(),
      totalUsers: this.getTotalUserCount(),
      rooms: [],
    };

    this.rooms.forEach((users, roomId) => {
      stats.rooms.push({
        roomId: roomId,
        userCount: users.size,
        users: Array.from(users),
      });
    });

    return stats;
  }

  /**
   * Remove a user from all rooms (useful on disconnect)
   * @param {string} userId - User identifier
   * @returns {Array<string>} Array of room IDs the user was removed from
   */
  removeUserFromAllRooms(userId) {
    const rooms = this.getUserRooms(userId);
    rooms.forEach(roomId => {
      this.removeUser(roomId, userId);
    });
    return rooms;
  }

  /**
   * Clear all rooms and users (useful for testing)
   */
  clear() {
    this.rooms.clear();
    this.userRooms.clear();
    console.log(`🗑️  [ROOM] Cleared all rooms and users`);
  }

  /**
   * Get other users in the same room as the given user
   * @param {string} roomId - Room identifier
   * @param {string} userId - User identifier
   * @returns {Array<string>} Array of other user IDs in the room
   */
  getOtherUsers(roomId, userId) {
    const allUsers = this.getUsers(roomId);
    return allUsers.filter(id => id !== userId);
  }
}

module.exports = { RoomManager };