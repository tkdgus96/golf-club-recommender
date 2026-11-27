import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity("shafts")
export class Shaft {
  @PrimaryColumn({ type: "varchar", length: 100 })
  id!: string;

  @Column({ type: "varchar", length: 100 })
  vendor!: string;

  @Column({ type: "varchar", length: 255 })
  title!: string;

  @Column({ type: "int" })
  category!: number;

  @Column({ type: "decimal", precision: 10, scale: 2 })
  x!: number;

  @Column({ type: "decimal", precision: 10, scale: 2 })
  y!: number;

  @Column({ type: "decimal", precision: 6, scale: 2 })
  weight!: number;

  @Column({ type: "varchar", length: 20 })
  flex!: string;

  @Column({ type: "varchar", length: 20 })
  tip!: string;

  @Column({ type: "varchar", length: 20 })
  butt!: string;

  @Column({ type: "varchar", length: 20 })
  torque!: string;

  @Column({ type: "varchar", length: 20 })
  launch!: string;

  @Column({ type: "varchar", length: 20 })
  spin!: string;

  @Column({ type: "varchar", length: 50 })
  type!: string;

  @Column({ type: "simple-array", default: "driver,fairway_wood" })
  applications!: string[];

  @Column({ type: "varchar", length: 255, nullable: true })
  imageUrl!: string | null;

  @Column({ type: "varchar", length: 120, nullable: true })
  sourceName!: string | null;

  @Column({ type: "varchar", length: 1000, nullable: true })
  sourceUrl!: string | null;

  @Column({ type: "decimal", precision: 3, scale: 2, nullable: true })
  dataConfidence!: number | null;

  // --- Stock (OEM-supplied) shafts -------------------------------------------
  // Research data: server/src/seed/research/stock-shafts.json

  @Column({ type: "boolean", default: false })
  isStock!: boolean;

  @Column({ type: "varchar", length: 60, nullable: true })
  stockOem!: string | null;

  @Column({ type: "varchar", length: 120, nullable: true })
  stockFamily!: string | null;

  @Column({ type: "int", nullable: true })
  stockYear!: number | null;

  /** "KR", "JP", "KR+JP" or "US" */
  @Column({ type: "varchar", length: 10, nullable: true })
  stockMarket!: string | null;

  @Column({ type: "simple-json", nullable: true })
  stockHeads!: string[] | null;

  /** proprietary | made_for | real_deal | unknown */
  @Column({ type: "varchar", length: 20, nullable: true })
  stockType!: string | null;

  /** oem_own_shaft | verified_statement | weak */
  @Column({ type: "varchar", length: 30, nullable: true })
  stockTypeEvidence!: string | null;

  /** Flex as the OEM prints it ("SR", "S (M-43)", "6.0"); `flex` is normalised */
  @Column({ type: "varchar", length: 40, nullable: true })
  flexLabel!: string | null;

  @Column({ type: "varchar", length: 40, nullable: true })
  kickPoint!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
