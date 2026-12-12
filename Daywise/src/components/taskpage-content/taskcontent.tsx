import { Text, ScrollView } from "react-native";
import { StyleSheet } from "react-native";
import { View } from "react-native";
export default function Taskcontent(){
    return(
        <>
        <View style={styles.container}>
            <Text style={styles.text}>Task Page</Text>
        </View>
        </>
    );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  text: {
    fontSize: 50
  }
});