export type UserRole = "admin" | "staff";

export type MeasureType =
  | "length_width"
  | "diameter"
  | "teeth_count"
  | "none";

export type AngleTag = "top" | "side" | "angled_45" | "closeup" | "other";

export type ScanMode = "single_multiview" | "multi_table";

export interface RawPredictionEntry {
  family_id: string;
  family_name: string;
  similarity_score: number;
  measured_length_mm: number | null;
  measured_width_mm: number | null;
}

export interface ScanRawPredictions {
  results: RawPredictionEntry[];
}

export interface ConfirmedPosEntry {
  variant_id: string;
  variant_label: string;
  family_id: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

export interface ScanConfirmedItems {
  items: ConfirmedPosEntry[];
}

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string;
          email: string;
          role: UserRole;
          created_at: string;
        };
        Insert: {
          id: string;
          email: string;
          role?: UserRole;
          created_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          role?: UserRole;
          created_at?: string;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          name: string;
          slug: string;
          display_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          display_order?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          display_order?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      product_families: {
        Row: {
          id: string;
          category_id: string;
          name: string;
          description: string | null;
          thumbnail_url: string | null;
          measure_type: MeasureType;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          category_id: string;
          name: string;
          description?: string | null;
          thumbnail_url?: string | null;
          measure_type?: MeasureType;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          category_id?: string;
          name?: string;
          description?: string | null;
          thumbnail_url?: string | null;
          measure_type?: MeasureType;
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_families_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
        ];
      };
      product_variants: {
        Row: {
          id: string;
          family_id: string;
          sku_code: string;
          variant_label: string;
          length_mm: number | null;
          width_mm: number | null;
          diameter_mm: number | null;
          unit: string;
          price: number;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          family_id: string;
          sku_code: string;
          variant_label: string;
          length_mm?: number | null;
          width_mm?: number | null;
          diameter_mm?: number | null;
          unit?: string;
          price: number;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          family_id?: string;
          sku_code?: string;
          variant_label?: string;
          length_mm?: number | null;
          width_mm?: number | null;
          diameter_mm?: number | null;
          unit?: string;
          price?: number;
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_variants_family_id_fkey";
            columns: ["family_id"];
            isOneToOne: false;
            referencedRelation: "product_families";
            referencedColumns: ["id"];
          },
        ];
      };
      product_embeddings: {
        Row: {
          id: string;
          family_id: string;
          embedding: string;
          angle_tag: AngleTag;
          sample_image_url: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          family_id: string;
          embedding: string | number[];
          angle_tag?: AngleTag;
          sample_image_url?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          family_id?: string;
          embedding?: string | number[];
          angle_tag?: AngleTag;
          sample_image_url?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_embeddings_family_id_fkey";
            columns: ["family_id"];
            isOneToOne: false;
            referencedRelation: "product_families";
            referencedColumns: ["id"];
          },
        ];
      };
      scan_logs: {
        Row: {
          id: string;
          scan_mode: ScanMode;
          latency_ms: number;
          detected_count: number;
          raw_predictions: ScanRawPredictions | Json;
          confirmed_items: ScanConfirmedItems | Json | null;
          is_corrected: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          scan_mode: ScanMode;
          latency_ms: number;
          detected_count?: number;
          raw_predictions?: ScanRawPredictions | Json;
          confirmed_items?: ScanConfirmedItems | Json | null;
          is_corrected?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          scan_mode?: ScanMode;
          latency_ms?: number;
          detected_count?: number;
          raw_predictions?: ScanRawPredictions | Json;
          confirmed_items?: ScanConfirmedItems | Json | null;
          is_corrected?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      match_product_families: {
        Args: {
          query_embedding: string | number[];
          match_threshold?: number;
          match_count?: number;
        };
        Returns: MatchedProductFamilyRpc[];
      };
      match_variant_by_dimensions: {
        Args: {
          p_family_id: string;
          p_length_mm?: number | null;
          p_width_mm?: number | null;
        };
        Returns: MatchedVariantByDimensionsRpc[];
      };
    };
  };
}

export type UserRow = Database["public"]["Tables"]["users"]["Row"];
export type CategoryRow = Database["public"]["Tables"]["categories"]["Row"];
export type ProductFamilyRow =
  Database["public"]["Tables"]["product_families"]["Row"];
export type ProductVariantRow =
  Database["public"]["Tables"]["product_variants"]["Row"];
export type ProductEmbeddingRow =
  Database["public"]["Tables"]["product_embeddings"]["Row"];
export type ScanLogRow = Database["public"]["Tables"]["scan_logs"]["Row"];

export interface MatchedProductFamilyRpc {
  family_id: string;
  family_name: string;
  category_id: string;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  max_similarity: number;
  avg_similarity: number;
  matched_angles_count: number;
}

export interface MatchedVariantByDimensionsRpc {
  variant_id: string;
  sku_code: string;
  variant_label: string;
  length_mm: number | null;
  width_mm: number | null;
  diameter_mm: number | null;
  unit: string;
  price: number;
  dimension_error_mm: number;
}
