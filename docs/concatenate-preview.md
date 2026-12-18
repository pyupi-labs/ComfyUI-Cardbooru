# Concatenate preview

In **Clean** and **Clean Advanced**, **Preview** shows the exact last executed text. Hover over a block or its label below the text to highlight both. Compact lines and continuous hover across line gaps avoid flicker. The palette is selected for the entire preview: source labels starting with Negative select a muted red prefix (#70474B) and dark red Negative blocks (#553333); labels starting with Positive select a gold prefix and green Positive blocks (#335533). If both types occur, or neither is identified, a simple neutral palette is used. Combined Cardbooru Positive + Negative titles do not select a palette on their own. Character blocks keep their girl/plum, boy/blue, other/violet, or multiple/bronze colors. Colors appear only on hover. **Copy** and **Close** sit at the bottom left; Copy copies the exact executed string without colors or labels.

Preview identifies Cardbooru's positive and negative outputs by their connections. Negative outputs use dark red even when they contain character count tags. Positive character blocks use their character colors.

Block metadata is captured during execution and follows underscore cleanup, comma cleanup, and merged character counts. Nested plain Cardbooru x3/x4 concatenators can be split when their source strings can be reconstructed exactly from the execution graph (including edited Cardbooru prompts and simple string nodes). Unrecognized or transformed upstream sources remain a single input block. The output sent downstream is unchanged. Run the workflow again after upgrading or changing prompts to refresh both text and source blocks.

Repeated character blocks use four shades within their own color family: pink for girls, blue for boys, violet for other characters, and bronze for multiple characters. Each family starts with its original color and advances independently; after four blocks its shades repeat. All fragments of one source share a shade, including the matching legend label.

[Back to the node guide](../README.md#concatenate)
