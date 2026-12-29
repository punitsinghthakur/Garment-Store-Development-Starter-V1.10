package local.garmentstore.poc;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LanLinkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
