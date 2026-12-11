import { ShopDocument } from '../../../database/schemas/shop/shop.schema';
import { ProductDocument } from '../../../database/schemas/product/product.schema';
import { ChatDocument } from '../../../database/schemas/chat/chat.schema';
import { MessageDocument } from '../../../database/schemas/chat/message.schema';

export interface IMarketplaceAdapter {
  /**
   * Fetch all active chats for a specific shop
   */
  getChats(shop: ShopDocument): Promise<ChatDocument[]>;

  /**
   * Fetch messages for a specific chat
   */
  getMessages(shop: ShopDocument, chat: ChatDocument): Promise<MessageDocument[]>;

  /**
   * Send a message to a specific chat on the marketplace
   */
  sendMessage(shop: ShopDocument, chat: ChatDocument, text: string, attachments?: string[]): Promise<void>;

  /**
   * Sync a list of products with the marketplace (create/update)
   */
  syncProducts(shop: ShopDocument, products: ProductDocument[]): Promise<void>;

  /**
   * Get orders from the marketplace
   * Note: OrderDocument should be replaced with the unified Order schema once implemented
   */
  getOrders(shop: ShopDocument): Promise<any[]>;
}
