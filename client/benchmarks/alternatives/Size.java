import org.xerial.snappy.Snappy;
import java.io.*;
import java.util.*;
class Size {
  public static void main(String[] args)throws Exception{
    var in=new DataInputStream(new BufferedInputStream(System.in));
    long[][] totals=new long[3][2];
    for(int i=0;i<Integer.parseInt(args[0]);i++)for(var pair:totals){
      byte[] bytes=new byte[in.readInt()];
      in.readFully(bytes);
      byte[] compressed=Snappy.compress(bytes);
      if(!Arrays.equals(bytes,Snappy.uncompress(compressed)))throw new AssertionError();
      pair[0]+=bytes.length;
      pair[1]+=compressed.length;
    }
    if(in.read()!=-1)throw new AssertionError();
    System.out.println(Arrays.deepToString(totals));
  }
}
